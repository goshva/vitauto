import { describe, expect, test } from 'bun:test';
import { app } from '../../src/server.ts';
import { seedRefs } from '../../db/seed.ts';
import { encodeSession } from '../../src/session.ts';
import { ROLES as ROLE_SPECS } from '../../src/domain/roles.ts';
import { NAV } from '../../src/views/nav.ts';

const LOGIN: Record<string, string> = {
  admin: '11111111-aaaa-1111-1111-111111111101',
  manager: '11111111-aaaa-1111-1111-111111111102',
  storekeeper: '11111111-aaaa-1111-1111-111111111103',
  mechanic: '11111111-aaaa-1111-1111-111111111104',
  municipality: '11111111-aaaa-1111-1111-111111111105',
};

const ROLES = Object.keys(ROLE_SPECS);

/** Код ответа на запрос вкладки под ролью. */
async function openFor(role: string, url: string): Promise<number> {
  const userId = LOGIN[role];
  if (!userId) return 0;
  const r = await app.request(url, {
    headers: { accept: 'text/html', cookie: `arm_session=${encodeSession({ userId, role })}` },
  });
  return r.status;
}

await seedRefs();

const expected: Record<string,string[]> = {
  admin: ['dashboard','lines','orders','tasks','client-import','supply','documents','directories','stock','unidentified','invoices','processes','audit'],
  manager: ['lines','orders','tasks','client-import','supply','documents','directories','stock','unidentified','invoices','processes'],
  storekeeper: ['lines','orders','tasks','documents','stock','unidentified','processes'],
  mechanic: ['lines','orders','tasks','documents','directories','processes'],
  municipality: ['lines','orders','client-import'],
};
const docs: Record<string,string[]> = {
  admin: ['returns','shipments','supplier-orders','work-orders','picking'],
  manager: ['returns','shipments','supplier-orders','work-orders','picking'],
  storekeeper: ['returns','shipments','picking'],
  mechanic: ['work-orders'],
  municipality: [],
};

for (const role of ROLES) {
  test(role + ' — меню, прямые ссылки и вкладки документов', async () => {
    const headers = { accept:'text/html', cookie:'arm_session='+encodeSession({userId:LOGIN[role]!,role}) };
    const allowed = expected[role]!;
    for (const tab of NAV) {
      const url = tab.key === 'documents' && role === 'mechanic' ? '/documents/work-orders' : tab.href;
      const response = await app.request(url,{ headers });
      expect(response.status, role+' '+url).toBe(allowed.includes(tab.key) ? 200 : 403);
      if (response.status !== 200) continue;
      const html = await response.text();
      const items: string[] = NAV.filter(item => html.includes('data-testid="'+item.testId+'"')).map(item => item.key);
      expect(items, role+' '+url).toEqual(allowed);
      if (allowed.includes('documents')) expect(html).toContain('href="/documents/'+docs[role]![0]+'" data-testid="nav-documents"');
      if (tab.key === 'documents') {
        for (const kind of docs.admin!) expect(html.includes('data-testid="tab-'+kind+'"')).toBe(docs[role]!.includes(kind));
      }
    }
    for (const kind of docs.admin!) {
      const path = '/documents/'+kind;
      const allowedKind = docs[role]!.includes(kind);
      expect(await openFor(role,path),role+' '+path).toBe(allowedKind ? 200 : 403);
      if (!allowedKind) expect(await openFor(role,path+'/123/print')).toBe(403);
    }
  },30000);
}



describe('вкладки: заявлено в разметке', () => {
  test('в панели 13 разделов, между строками и задачами расположен список заказов', () => {
    expect(NAV).toHaveLength(13);
    expect(NAV.slice(1,4).map(n=>n.key)).toEqual(['lines','orders','tasks']);
  });

  test('Переключение ролей в задачах доступно администратору', async()=>{
    for (const role of ['manager','storekeeper','mechanic']) {
      expect(await openFor('admin','/tasks?role='+role)).toBe(200);
      expect(await openFor(role,'/tasks?role='+role)).toBe(200);
      expect(await openFor(role,'/tasks?role='+(role==='manager'?'mechanic':'manager'))).toBe(403);
    }
    for (const role of ['storekeeper','mechanic']) expect(await openFor(role,'/manager')).toBe(403);
  });

  test('у каждого раздела есть адрес, подпись и идентификатор для проверки', () => {
    for (const n of NAV) {
      expect(n.href, `${n.key}: нет адреса`).toMatch(/^\//);
      expect(n.title.length, `${n.key}: пустая подпись`).toBeGreaterThan(1);
      expect(n.testId, `${n.key}: нет идентификатора`).toMatch(/^nav-/);
    }
  });
});

describe('вкладки: что происходит на самом деле', () => {
  test('«Сводка» открыта администратору и закрыта остальным', async () => {
    expect(await openFor('admin', '/'), 'администратору сводка закрыта').toBe(200);
    for (const role of ROLES.filter((r) => r !== 'admin')) {
      expect(await openFor(role, '/'), `${role} открыл сводку`).toBe(403);
    }
  });

  test('планирование открыто механику и администратору',async()=>{
    for (const role of ROLES)
      expect(await openFor(role,'/mechanic-services')).toBe(['admin','mechanic'].includes(role)?200:403);
  });

  test('БЕЗ ВХОДА вкладки ВЕДУТ НА ВХОД — дыра закрыта 20.11.2026', async () => {
    // БЫЛО (зафиксировано этим тестом до 20.11.2026): экраны открывались без сессии, и
    // роль в них была пустой. Это был найденный дефект, а не желаемое поведение.
    //
    // СТАЛО: прослойка `requireSession` уводит браузер на вход, а данные отвечают 401.
    // Проверяется ИМЕННО это — иначе «дыру закрыли» осталось бы на словах.
    for (const tab of NAV) {
      const r = await app.request(tab.href, { headers: { accept: 'text/html' } });
      expect(r.status, `${tab.title}: экран открылся без входа`)
        .toBe(302);
      expect(r.headers.get('location'), `${tab.title}: не ведёт на вход`).toContain('/login');
    }
  });

  test('ДАННЫЕ БЕЗ ВХОДА НЕ ОТДАЮТСЯ — дыра B1 закрыта', async () => {
    // БЫЛО: `/lines` отдавал JSON без сессии — вместе с `costPrice` и `costSum`.
    // СТАЛО: 401 с тем же типом ошибки, что и всё API.
    const r = await app.request('/lines', { headers: { accept: 'application/json' } });
    expect(r.status, 'данные отдаются без входа').toBe(401);

    const body = (await r.json()) as { code: string; traceId?: string };
    expect(body.code, 'отказ не в формате Problem').toBe('unauthorized');
    expect(body.traceId, 'в отказе нет номера запроса').toBeTruthy();
  });
});

describe('Права на значения колонок', () => {
  test('Кладовщику и механику виден заголовок, но скрыта себестоимость', async () => {
    for (const role of ['storekeeper','mechanic']) {
      const r=await app.request('/lines?tasks=all&view=sales',{headers:{
        accept:'text/html',cookie:'arm_session='+encodeSession({userId:LOGIN[role]!,role})}});
      const html=await r.text();
      expect(html).toContain('>Цена (себес.)<');
      const prices=html.match(/<td[^>]*data-column-id="price"[^>]*>.*?<\/td>/g) ?? [];
      for(const td of prices) {
        expect(td).toContain('data-source-state="RESTRICTED_VALUE"');
        expect(td).toContain('>закрыто<');
        expect(td).not.toContain('data-value=');
      }
    }
  });

  test('ЦЕНА ПРОДАЖИ видна всем ролям — это решение, а не недосмотр', async () => {
    // Если заказчик захочет закрыть и её — это ОТДЕЛЬНОЕ решение, и его надо получить
    // явно. Расширять запрет шире написанного в ФТ нельзя: кладовщик выписывает
    // отгрузочные документы, и цена продажи в них есть.
    for (const role of ROLES) {
      const r = await app.request('/lines', {
        headers: {
          accept: 'text/html',
          cookie: `arm_session=${encodeSession({ userId: LOGIN[role]!, role })}`,
        },
      });
      const head = /<thead>[\s\S]*?<\/thead>/.exec(await r.text())?.[0] ?? '';
      expect(head, `${role}: колонка «Цена» пропала`).toContain('>Цена продажи<');
    }
  });

  test('ЧИСЛО КОЛОНОК В ЗАГОЛОВКЕ И В СТРОКЕ СОВПАДАЕТ', async () => {
    // Иначе таблица поедет: подписи сдвинутся относительно ячеек, и это заметят глазами,
    // а не проверкой.
    //
    // СЧИТАЕМ `<th` С ПРОБЕЛОМ ИЛИ ЗАКРЫВАЮЩЕЙ СКОБКОЙ, а не просто `<th`: шаблон `<th`
    // совпадает и с `<thead`, и первая версия проверки считала лишнюю колонку. Ошибка была
    // в проверке, а не в разметке.
    for (const role of ROLES) {
      const r = await app.request('/lines', {
        headers: {
          accept: 'text/html',
          cookie: `arm_session=${encodeSession({ userId: LOGIN[role]!, role })}`,
        },
      });
      const html = await r.text();
      const head = /<thead>[\s\S]*?<\/thead>/.exec(html)?.[0] ?? '';
      const body = /<tbody id="lines-body"[\s\S]*?<\/tbody>/.exec(html)?.[0] ?? '';
      const headCols = (head.split('<tr>').at(-1)!.match(/<th[ >]/g) ?? []).length;
      const firstRow = /<tr class="line-row"[\s\S]*?<\/tr>/.exec(body)?.[0] ?? '';
      if (firstRow === '') continue;   // строк нет — сверять нечего
      const rowCols = (firstRow.match(/<td/g) ?? []).length;
      expect(rowCols, `${role}: в заголовке ${headCols} колонок, в строке ${rowCols}`)
        .toBe(headCols);
    }
  });
});
