import { beforeEach, describe, expect, test } from 'bun:test';
import { request, USERS } from '../helpers/request.ts';
import { resetTo, seedProcess, seedRefs } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';

// Карта процессов как ЧАСТЬ приложения, а не отдельная страница.
//
// Проверяется главное: схема связана с РЕАЛЬНЫМИ данными. Шаг процесса знает своё
// состояние строки, поэтому по схеме видно не «как должно быть», а «сколько сейчас
// строк на этом шаге». Схема, оторванная от данных, — это картинка.

const html = async (url: string) => {
  const r = await request(url, { headers: { accept: 'text/html' } });
  return { status: r.status, body: await r.text() };
};

beforeEach(async () => {
  await seedRefs();
  await resetTo('happy');
  await seedProcess('stock');
});

describe('GET /processes — общая схема', () => {
  test('страница открывается и показывает все 12 процессов', async () => {
    const { status, body } = await html('/processes');
    expect(status).toBe(200);
    expect(body).toContain('data-testid="page-processes"');

    for (const id of ['happy', 'stock', 'mixed_order', 'delivery_split', 'virtual_buy',
      'defect', 'cancel_supplier', 'return', 'return_mgr', 'return_internal', 'car_repair_in']) {
      expect(body, `процесс ${id} не показан`).toContain(`data-testid="process-${id}"`);
    }
  });

  test('у каждого процесса видно число шагов и название', async () => {
    const { body } = await html('/processes');
    expect(body).toContain('Основной: закупка → отгрузка');
    expect(body).toContain('Возврат от клиента');
    // 131 шаг — из модели: 120 было до возврата шага M3 в сценарий ремонта
    // («зарезервировали, не хватило — заказали») и добавления сценария
    // «ремонт со склада» (docs/fix-plan.md §3.1).
    expect(body).toContain('131');
  });

  test('показана общая статистика по состояниям', async () => {
    const { body } = await html('/processes');
    expect(body).toContain('data-testid="stats-by-status"');

    // В базе две строки в «Новый» (сиды happy и stock) — это и есть данные схемы.
    const stats = await pool.query<{ n: string }>(
      `select count(*)::text n from line where not deleted and status = 'new'`,
    );
    expect(Number(stats.rows[0]!.n)).toBe(2);
    expect(body).toContain('data-testid="stat-new"');
  });

  test('статистика пересчитывается после смены состояния', async () => {
    await pool.query(`update line set status = 'reserve' where status = 'new'`);
    const { body } = await html('/processes');
    expect(body).toContain('data-testid="stat-reserve"');
  });
});

describe('переключение на процесс', () => {
  test('карточка процесса открывается по ссылке', async () => {
    const { status, body } = await html('/processes/happy');
    expect(status).toBe(200);
    expect(body).toContain('data-testid="page-process-happy"');
    expect(body).toContain('Основной: закупка → отгрузка');
  });

  test('видны шаги с подписями узлов и состояниями', async () => {
    const { body } = await html('/processes/happy');
    expect(body).toContain('data-testid="step-1"');
    // Первый шаг — заявка клиента (N1).
    expect(body).toContain('Заявка');
    // Состояние после шага.
    expect(body).toContain('data-testid="step-status-1"');
  });

  test('HTMX-панель переключает процесс без перезагрузки', async () => {
    const { status, body } = await html('/ui/processes/panel?process=return');
    expect(status).toBe(200);
    expect(body).toContain('data-testid="process-panel"');
    expect(body).toContain('Возврат от клиента');
  });

  test('неизвестный процесс → 404 со списком допустимых', async () => {
    const { status, body } = await html('/processes/нетакого');
    expect(status).toBe(404);
    expect(body).toContain('happy');
  });

  test('все 12 процессов открываются карточкой', async () => {
    const ids = ['happy', 'stock', 'mixed_order', 'delivery_split', 'virtual_buy',
      'defect', 'cancel_supplier', 'return', 'return_mgr', 'return_internal', 'car_repair_in'];
    for (const id of ids) {
      const { status } = await html(`/processes/${id}`);
      expect(status, `${id}: карточка не открылась`).toBe(200);
    }
  });
});

describe('связь схемы с данными', () => {
  test('очередь менеджера заменяет старый выбор только при первой видимой отметке',async()=>{
    const actor=USERS.manager!;
    const current='b0000000-0000-0000-0000-000000000001';
    const old='b0000000-0000-0000-0000-000000000002';
    await pool.query("update line set process_id='happy',process_step=5,status='ordered' where id=$1",[old]);
    await pool.query("update line set process_step=3 where id=$1",[current]);
    await pool.query('insert into line_selection(actor_id,line_id) values ($1,$2),($3,$2)',[actor,old,USERS.admin]);
    const filters={queue:'happy.3.ready.admin',view:'sales',tasks:'all'};
    const read=async()=> (await request('/lines?'+new URLSearchParams(filters),{headers:{accept:'text/html'}},'manager')).text();
    const choose=(ids:string,single=false)=>request('/ui/lines/'+(single?ids+'/toggle':'select-page'),{
      method:'POST',body:new URLSearchParams({...filters,ids,selected:'true'}),
    },'manager');
    const saved=async(user=actor)=>(await pool.query('select line_id from line_selection where actor_id=$1',[user])).rows.map(r=>r.line_id);
    const page=await read();
    expect(page).toContain('data-marked-count="0"');
    expect(page).not.toContain('reveal-selection');
    expect(await saved()).toEqual([old]);
    expect((await choose(old)).status).toBe(409);
    expect(await saved()).toEqual([old]);
    expect((await choose(current,true)).status).toBe(200);
    expect(await saved()).toEqual([current]);
    expect(await saved(USERS.admin)).toEqual([old]);
    expect(await read()).toContain('data-marked-count="1"');
    await pool.query("update line set process_step=3,status='new' where id=$1",[old]);
    expect((await choose(old)).status).toBe(409);
    expect(await saved()).toEqual([current]);
    await pool.query("update line set process_step=5,status='ordered' where id=$1",[current]);
    expect((await choose(old)).status).toBe(200);
    expect(await saved()).toEqual([old]);
  });
  test('одинаковый статус не дублирует шаги, администратор видит все роли',async()=>{
    const stock=await html('/processes/stock');
    expect(stock.body).toContain('data-testid="step-count-1">1<');
    expect(stock.body).toContain('data-testid="step-count-2">0<');
    expect(stock.body).toContain('data-testid="load-admin-ready">1<');
    await pool.query("update line set process_step=6,status='assembly' where process_id='stock'");
    const all=await html('/processes');
    expect(all.body).toContain('data-testid="load-admin-ready">2<');
    expect(all.body).toContain('data-testid="load-storekeeper-ready">1<');
    expect(all.body).toContain('data-testid="load-manager-ready">1<');
  });

  test('нехватка резерва и ожидание поставки разделены, завершение убирает задачу',async()=>{
    await pool.query("update line set process_step=4,status='reserve' where process_id='stock'");
    const panel=async()=> (await html('/ui/processes/panel?process=stock')).body;
    expect(await panel()).toContain('data-testid="load-manager-blocked">1<');
    await pool.query(`with so as (insert into supplier_order(number,status) values ('WAIT-STOCK','confirmed') returning id)
      update line b set supplier_order_id=so.id,operation='purchase',parent_line_id=s.id,
        nomenclature_id=s.nomenclature_id,status='ordered',process_step=4
      from so,line s where b.process_id='happy' and s.process_id='stock'`);
    const waiting=await panel();
    expect(waiting).toContain('Ожидается поставка · WAIT-STOCK');
    expect(waiting).toContain('data-testid="load-manager-waiting">1<');
    expect(waiting).toContain('data-testid="load-admin-blocked">0<');
    await pool.query("update supplier_order set status='received' where number='WAIT-STOCK'");
    expect(await panel()).toContain('data-testid="load-manager-waiting">0<');
    await pool.query("update line set status='closed',process_step=11 where process_id='stock'");
    expect(await panel()).toContain('data-testid="load-admin-ready">0<');
  });

  test('шаг показывает, сколько строк сейчас в его состоянии', async () => {
    const { body } = await html('/processes/happy');
    // Обе строки сидов в «Новый» — шаг со статусом new обязан это показать.
    expect(body).toContain('data-testid="step-count-');
  });

  test('карточка процесса ведёт в список строк с этим состоянием', async () => {
    const { body } = await html('/processes/happy');
    expect(body).toContain('href="/lines?queue=happy.0.all.admin&amp;tasks=all&amp;view=sales&amp;status=new"');
    expect(body.indexOf('data-testid="stats-by-status"')).toBeGreaterThan(body.indexOf('data-testid="process-scheme"'));
    const url=body.match(/href="([^"]+)"\x3eК выполнению · 1<\/a>/)?.[1]?.replaceAll('&amp;','&');
    expect(url).toBe('/lines?queue=happy.1.ready.admin&tasks=all&view=sales');
    const list=await html(url!);
    expect(list.status).toBe(200);
    expect(list.body).toContain('data-rows="1"');
    expect(list.body).toContain('data-testid="row-b0000000-0000-0000-0000-000000000001"');
    expect(list.body).not.toContain('data-testid="row-b0000000-0000-0000-0000-000000000002"');
  });
});

describe('навигация', () => {
  test('ссылка в шапке ведёт на карту процессов, а не в 404', async () => {
    const { body } = await html('/lines');
    expect(body).toContain('data-testid="nav-process"');
    expect(body, 'ссылка ведёт на статичный process.html, которого нет в прототипе')
      .not.toContain('href="/process.html"');
    expect(body).toContain('href="/processes"');
  });
});
