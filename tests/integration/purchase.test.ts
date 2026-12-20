import { beforeEach, describe, expect, test } from 'bun:test';
import { request, USERS } from '../helpers/request.ts';
import { seedExtra, seedProcess, seedRefs } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';
import { checkAccess } from '../../src/domain/access.ts';

// ФТ v2 п. 16: «Закупка из рабочего места. Форма выбора поставщика — справочник
// „Контрагенты“ по алфавиту. Если позиция уже покупалась — подсказка „у кого и по
// какой цене“ по истории закупок и остаткам, плюс блок „Аналоги“».
//
// Решение заказчика (14.11.2026): кнопка в рабочем месте снабжения И у
// администратора; право вшито в роль менеджера и администратора.

type Role = 'admin' | 'manager' | 'storekeeper' | 'mechanic';
// Роль несёт СЕССИЯ, а не заголовок: помощник ставит её третьим аргументом.
const as = () => ({ accept: 'text/html' });

const NOM = '77777777-7777-7777-7777-777777777702';
const NOM_ANALOG = '77777777-7777-7777-7777-777777777709';

const json = async (url: string, role: Role = 'admin') => {
  const r = await request(url, { headers: { accept: 'application/json' } }, role);
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
const html = async (url: string, role: Role = 'admin') => {
  const r = await request(url, { headers: as() }, role);
  return { status: r.status, body: await r.text() };
};
const uiPost = (url: string, body: Record<string, string>, role: Role = 'admin') =>
  request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams(body).toString(),
  }, role);

/** Строка снабжения с номенклатурой, отмеченная для закупки. */
async function markedSupplyLine(): Promise<string> {
  const id = String((await pool.query<{ id: string }>(
    `select id from line where not deleted limit 1`)).rows[0]!.id);
  await pool.query(
    `update line set nomenclature_id = $2, status = 'ordered' where id = $1`, [id, NOM]);
  await uiPost(`/ui/lines/${id}/toggle`, { selected: 'true' });
  return id;
}

beforeEach(async () => {
  await seedRefs();
  await seedExtra.clear();
  await seedProcess('happy');
});

describe('№16 · кнопка «Новая закупка»', () => {
  test('есть в рабочем месте снабжения', async () => {
    const { body } = await html('/supply');
    expect(body, 'кнопки закупки нет в снабжении').toContain('data-testid="chain-purchase"');
    expect(body, 'кнопка не открывает форму').toContain('/ui/supply/new-purchase');
  });

  test('есть и в списке строк — тот же обработчик', async () => {
    const { body } = await html('/lines');
    expect(body).toContain('data-testid="chain-purchase"');
  });

  test('право вшито в роль: менеджер и администратор', () => {
    expect(checkAccess('manager', 'purchase.create')).toBeNull();
    expect(checkAccess('admin', 'purchase.create')).toBeNull();
  });

  test('кладовщику закупка закрыта — он принимает, а не покупает', () => {
    expect(checkAccess('storekeeper', 'purchase.create')).toBeTruthy();
    expect(checkAccess('mechanic', 'purchase.create')).toBeTruthy();
  });

  test('кладовщику форма не открывается, и причина названа', async () => {
    const id = await markedSupplyLine();
    expect(id).toBeTruthy();

    const r = await html('/ui/supply/new-purchase', 'storekeeper');
    expect(r.status).toBe(403);
    expect(r.body, 'отказ без причины').toContain('purchase.create');
  });

  test('закупку нельзя создать кладовщику — сервер, а не только кнопка', async () => {
    await markedSupplyLine();
    const r = await uiPost('/ui/supply/purchase', { supplierId: '' }, 'storekeeper');
    expect(r.status).toBe(403);
  });
});

describe('№16 · форма выбора поставщика', () => {
  test('поставщики идут ПО АЛФАВИТУ', async () => {
    const { status, body } = await json('/suppliers');
    expect(status).toBe(200);

    const names = (body.items as { name: string }[]).map((s) => s.name);
    expect(names.length, 'поставщиков нет').toBeGreaterThan(1);
    expect(names, 'порядок не алфавитный').toEqual([...names].sort());
  });

  test('в списке только ПОСТАВЩИКИ — заказчиков там быть не должно', async () => {
    const { body } = await json('/suppliers');
    const ids = (body.items as { id: string }[]).map((s) => s.id);

    const notSuppliers = await pool.query<{ n: string }>(
      `select count(*)::text n from counterparty
        where id = any($1::uuid[]) and not is_supplier`, [ids]);
    expect(Number(notSuppliers.rows[0]!.n), 'в выборе поставщика оказался заказчик').toBe(0);
  });

  test('форма открывается и показывает выбор поставщика', async () => {
    await markedSupplyLine();
    const { status, body } = await html('/ui/supply/new-purchase');

    expect(status).toBe(200);
    expect(body).toContain('data-testid="purchase-form"');
    expect(body).toContain('data-testid="purchase-supplier"');
    expect(body).toContain('Создать закупку');
  });

  test('без отмеченной строки форма объясняет, что делать', async () => {
    const { body } = await html('/ui/supply/new-purchase');
    expect(body, 'пустая форма без объяснения').toContain('data-testid="purchase-note"');
  });
});

describe('№16 · «у кого и по какой цене»', () => {
  test('история закупок показывает поставщика и цену', async () => {
    // Выбор поставщика сам по себе не подтверждает приёмку.
    const id = await markedSupplyLine();
    const supplier = String((await pool.query<{ id: string }>(
      `select id from counterparty where is_supplier and deleted_at is null limit 1`)).rows[0]!.id);
    await pool.query(
      `update line set supplier_id = $2, cost_price = 1234.50, order_date = current_date
        where id = $1`, [id, supplier]);

    const path='/nomenclature/'+NOM+'/purchase-history';
    expect((await json(path)).body.history).toEqual([]);
    const {rows:[r]}=await pool.query("insert into receipt(number,operation,counterparty_id,posted) values('W2-01','purchase',$1,false) returning id",[supplier]);
    await pool.query('update line set receipt_id=$2 where id=$1',[id,r.id]);
    await pool.query("insert into stock_move(nomenclature_id,line_id,kind,quantity) values($1,$2,'receipt',1)",[NOM,id]);
    expect((await json(path)).body.history).toEqual([]);
    await pool.query('update receipt set posted=true where id=$1',[r.id]);
    expect((await json(path,'storekeeper')).status).toBe(403);
    const { status, body } = await json(path);
    expect(body.history).toMatchObject([{receiptId:r.id,receiptNumber:'W2-01'}]);
    expect((await html('/ui/supply/'+id+'/offers','manager')).body).toContain('Приход № W2-01');
    const {rows:[so]}=await pool.query("insert into supplier_order(number,operation,status) values('W2-CANCEL','purchase','cancelled') returning id");
    await pool.query('update line set supplier_order_id=$2 where id=$1',[id,so.id]);
    expect((await json(path)).body.history).toEqual([]);
    expect(status).toBe(200);

    const history = body.history as { supplier: string; price: string }[];
    expect(history.length, 'история закупок пуста').toBeGreaterThan(0);
    expect(history[0]!.price, 'цена не попала в историю').toBe('1234.50');
    expect(history[0]!.supplier, 'поставщик не назван').toBeTruthy();
  });

  test('история показывает и остаток, и то, что уже заказано', async () => {
    await markedSupplyLine();
    const { body } = await json(`/nomenclature/${NOM}/purchase-history`);

    expect(body, 'нет остатка').toHaveProperty('onHand');
    expect(body, 'нет «уже заказано» — снабженец купит лишнее').toHaveProperty('onOrder');
  });

  test('без истории форма прямо об этом говорит', async () => {
    const id = await markedSupplyLine();
    await pool.query('update line set supplier_id=null where id=$1', [id]);
    const { body } = await html('/ui/supply/new-purchase');
    expect(body, 'нет объяснения при пустой истории').toContain('data-testid="purchase-no-history"');
  });

  test('неизвестная номенклатура → 404, а не пустой ответ', async () => {
    const { status } = await json('/nomenclature/00000000-0000-0000-0000-0000000000ff/purchase-history');
    expect(status).toBe(404);
  });
});

describe('№16 · блок «Аналоги»', () => {
  test('аналог показывается с остатком', async () => {
    await pool.query("insert into stock_move(nomenclature_id,kind,quantity) values($1,'receipt',5),($1,'reserve',4)",[NOM_ANALOG]);
    const { body } = await json(`/nomenclature/${NOM}/purchase-history`);
    const analogs = body.analogs as { id: string; name: string; onHand: string }[];

    expect(analogs.find(a=>a.id===NOM_ANALOG)).toMatchObject({available:'1.000',onHand:'5.000'});
    expect(analogs.length, 'аналогов нет').toBeGreaterThan(0);
    expect(analogs[0]!.id).toBe(NOM_ANALOG);
    expect(analogs[0], 'нет остатка аналога — непонятно, есть ли замена').toHaveProperty('onHand');
  });

  test('связь ищется в ОБЕ стороны', async () => {
    // Связь заведена от A-002 к A-002B. Со стороны A-002B она должна находиться тоже:
    // иначе половина аналогов терялась бы в зависимости от карточки.
    const { body } = await json(`/nomenclature/${NOM_ANALOG}/purchase-history`);
    const analogs = body.analogs as { id: string }[];
    expect(analogs.map((a) => a.id), 'обратная связь не найдена').toContain(NOM);
  });

  test('позиция не может быть аналогом сама себе — это держит база', async () => {
    let denied = false;
    try {
      await pool.query(`update nomenclature set analog_id = id where id = $1`, [NOM]);
    } catch {
      denied = true;
    }
    expect(denied, 'проверка «не сам себе» отсутствует').toBe(true);
  });

  test('аналог ссылается на существующую номенклатуру', async () => {
    let denied = false;
    try {
      await pool.query(`update nomenclature set analog_id = $2 where id = $1`,
        [NOM, '00000000-0000-0000-0000-0000000000ff']);
    } catch {
      denied = true;
    }
    expect(denied, 'внешнего ключа на аналог нет').toBe(true);
  });

  test('без аналогов форма говорит об этом, а не молчит', async () => {
    await pool.query(`update nomenclature set analog_id = null where analog_id is not null`);
    await markedSupplyLine();
    const { body } = await html('/ui/supply/new-purchase');
    expect(body).toContain('data-testid="purchase-no-analogs"');
  });
});

describe('№16 · создание закупки из формы', () => {
  test('закупка создаётся с ВЫБРАННЫМ поставщиком', async () => {
    const id = await markedSupplyLine();
    const supplier = String((await pool.query<{ id: string }>(
      `select id from counterparty where is_supplier and deleted_at is null
        order by name limit 1`)).rows[0]!.id);

    const r = await uiPost('/ui/supply/purchase', { lineId: id, supplierId: supplier });
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('data-testid="purchase-done"');

    const so = await pool.query<{ counterparty_id: string | null }>(
      `select counterparty_id from supplier_order order by created_at desc limit 1`);
    expect(so.rows[0]!.counterparty_id, 'поставщик не тот, кого выбрали').toBe(supplier);
  });

  test('без выбранного поставщика закупка не создаётся', async () => {
    const id = await markedSupplyLine();
    const before = Number((await pool.query<{ n: string }>(
      `select count(*)::text n from supplier_order`)).rows[0]!.n);

    const r = await uiPost('/ui/supply/purchase', { lineId: id, supplierId: '' });
    expect(r.status).toBe(400);

    const after = Number((await pool.query<{ n: string }>(
      `select count(*)::text n from supplier_order`)).rows[0]!.n);
    expect(after, 'закупка создалась без поставщика').toBe(before);
  });

  test('неопознанную позицию закупать не даёт — сначала опознание', async () => {
    const id = String((await pool.query<{ id: string }>(
      `select id from line where not deleted limit 1`)).rows[0]!.id);
    await pool.query(`update line set nomenclature_id = null, status = 'ordered' where id = $1`, [id]);
    await uiPost(`/ui/lines/${id}/toggle`, { selected: 'true' });

    const { body } = await html('/ui/supply/new-purchase');
    expect(body, 'неопознанную позицию предлагают закупать').toContain('purchase-need-identify');
    expect(body, 'нет ссылки на экран опознания').toContain('/unidentified');
  });
});

describe('M4 и явная закупка', () => {
  const countOrders = async () => Number((await pool.query('select count(*) from supplier_order')).rows[0].count);

  test('M4 обрабатывает личный выбор без закупки, подтверждение создаёт один документ', async () => {
    const id = await markedSupplyLine();
    await pool.query("update line set status='reserve' where id=$1", [id]);
    await pool.query('insert into line_selection(line_id,actor_id) values ($1,$2)', [id, USERS.manager]);
    const before = await countOrders();
    const response = await uiPost('/ui/lines/job', {});
    expect(response.status).toBe(200);
    expect(await countOrders()).toBe(before);
    const line = await pool.query('select status,supplier_order_id from line where id=$1', [id]);
    expect(line.rows[0]).toEqual({status:'ordered',supplier_order_id:null});
    expect((await pool.query('select actor_id from line_selection where line_id=$1', [id])).rows)
      .toEqual([{actor_id:USERS.manager}]);

    await uiPost('/ui/lines/' + id + '/toggle', {selected:'true'});
    const form = await html('/ui/supply/new-purchase');
    expect(form.body).toContain('value="' + id + '"');
    expect(await countOrders()).toBe(before);
    const supplierId = '66666666-6666-6666-6666-666666666604';
    const result = await uiPost('/ui/supply/purchase', {lineId:id,supplierId});
    expect(result.status).toBe(200);
    expect(await countOrders()).toBe(before + 1);
    expect((await pool.query('select supplier_order_id from line where id=$1', [id])).rows[0].supplier_order_id).toBeTruthy();
    expect((await uiPost('/ui/supply/purchase', {lineId:id,supplierId})).status).toBe(409);
    expect(await countOrders()).toBe(before + 1);
  });

  test('M4 без личного выбора игнорирует глобальную отметку и не создаёт закупку', async () => {
    await pool.query('update line_mark set marked=true');
    const before = await countOrders();
    const response = await uiPost('/ui/lines/job', {});
    expect(await response.text()).toContain('Выберите строки для задания.');
    expect(await countOrders()).toBe(before);
    expect((await pool.query('select status,marked from line join line_mark using(id)')).rows)
      .toEqual([{status:'new',marked:true}]);
  });
});
