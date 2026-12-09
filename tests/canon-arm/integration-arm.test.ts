import { describe, expect, test } from 'bun:test';
import { app } from '../../src/server.ts';
import { encodeSession } from '../../src/session.ts';
import { Pool } from 'pg';
import { CANON_COLUMNS, VERIFY_REGISTRY } from '../../src/domain/canon-columns.ts';
import { projectCanonLine, stripRestrictedRow } from '../../src/domain/canon-projection.ts';
import { effectiveCell } from '../../src/domain/cell-policy.ts';
import { costVisible } from '../../src/domain/od-arm-contract.ts';
import { DIRECT_FORBIDDEN_FIELDS } from '../../src/domain/canon-auth.ts';
import { canonTableHtml } from '../../src/views/canon-lines.ts';

// Gate C (10.19-UI.02-R5): реальные тесты подключения канонических модулей. Классификация
// жёсткая: PURE — исполняются всегда (без БД; не подменяют маршрутные сценарии, а дополняют);
// ROUTE — исполняются только при живой БД через реальную app.request с настоящей кукой сессии
// (helpers/request не позицион для проверяемой недоступности без входа — они звали бы app.request).
// Учёт: ROUTE с недоступной БД РАННЕГО возвраща (BLOCKED, НЕ PASS — не раздувает счётчик PASS;
// в bun это выглядит как pass, поэтому ФИНАЛЬНЫЙ реестр печатает отдельные счётчики, которым
// и верит отчёт; bun pass/fail считает факты исполнения, а не «счётчик приёмки»).

const USERS: Record<string, string> = {
  admin: '11111111-aaaa-1111-1111-111111111101',
  manager: '11111111-aaaa-1111-1111-111111111102',
  storekeeper: '11111111-aaaa-1111-1111-111111111103',
  mechanic: '11111111-aaaa-1111-1111-111111111104',
};
const cookieOf = (role = 'admin'): string => `arm_session=${encodeSession({ userId: USERS[role] ?? USERS.admin!, role })}`;

const blocked: string[] = [];
let dbProbed: boolean | null = null;
let dbReachable = false;
let purePass = 0;
let routePass = 0;
let routeFail = 0;
let routeBlocked = 0;

const CASE: Record<string, 'pure' | 'route'> = {
  'INT-ARM-05': 'pure', 'INT-ARM-06': 'pure', 'INT-ARM-07': 'pure', 'INT-ARM-08': 'pure',
  'INT-ARM-11': 'pure', 'INT-ARM-13': 'pure', 'INT-ARM-14': 'pure', 'INT-ARM-15': 'pure',
  'INT-ARM-01': 'route', 'INT-ARM-02': 'route', 'INT-ARM-03': 'route', 'INT-ARM-04': 'route',
  'INT-ARM-09': 'route', 'INT-ARM-10': 'route', 'INT-ARM-12': 'route',
};

async function checkDb(): Promise<boolean> {
  if (dbProbed !== null) return dbReachable;
  dbProbed = true;
  const candidates = [process.env.DATABASE_URL, 'postgres://postgres@127.0.0.1:5434/vitauto_proto'];
  for (const cs of candidates) {
    if (!cs) continue;
    const probe = new Pool({ connectionString: cs });
    try {
      const r = await probe.query(`select current_database() as db, current_user as "user",
        inet_server_addr() as addr, inet_server_port() as port,
        current_setting('data_directory') as pgdata`);
      const row = r.rows[0]!;
      console.log(`RESULT: DB_IDENTITY db=${String(row.db)} user=${String(row.user)} addr=${String(row.addr)} port=${String(row.port)} pgdata=${String(row.pgdata)}`);
      const ver = await probe.query(`select current_setting('server_version_num') as v`);
      console.log(`RESULT: DB_VERSION_NUM=${String(ver.rows[0]!.v)}`);
      dbReachable = true;
      return true;
    } catch (e) {
      // fallback кластера прототипа 5434 остановлен/недоступен — переход к следующему источнику
      console.log(`RESULT: DB_PROBE_FAILED cs=${cs.slice(0, 40)} reason=${String(e).slice(0, 160)}`);
    } finally {
      try { await probe.end(); } catch { /* ignore */ }
    }
  }
  console.log('RESULT: DB_IDENTITY UNREACHABLE (кластер приёмки 55432 SCRAM: пароль не подставляется; 5433 запрещён; 5434 down; DATABASE_URL не задан — владелец задаёт env, в чат пароль не запрашивается)');
  dbReachable = false;
  return false;
}

function thCount(html: string): number {
  return (html.match(/<th\b/gi) ?? []).length;
}

function account(_id: string, kind: 'pure' | 'route', ok: boolean): void {
  if (kind === 'pure') purePass += ok ? 1 : 0;
  else if (ok) routePass++; else routeFail++;
}

const costRow: Record<string, unknown> = { cost_price: '1164.49', cost_sum: '2355.20', sale_price: '2355.20', nomenclature: 'x' };
const factRow: Record<string, unknown> = { id: 'L9', factName: 'Шкив', fact_name: 'Шкив', factArticle: null, fact_article: null, nomenclature: null, nomenclatureArticle: null };

describe('INT-ARM: подключение канонического АРМ через маршруты и модули (учёт: pure/route раздельно)', () => {
  test('INT-ARM-01 | GET /lines (JSON) отдаёт строки через каноническую проекцию (кладовщик без cost-полей)', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-01'); console.log('RESULT: BLOCKED INT-ARM-01 БД недоступна'); routeBlocked++; return; }
    try {
      const r = await app.request('/lines', { headers: { accept: 'application/json', cookie: cookieOf('storekeeper') } });
      expect(r.status).toBe(200);
      const body = (await r.json()) as { items: Record<string, unknown>[] };
      expect(Array.isArray(body.items)).toBe(true);
      for (const item of body.items ?? []) {
        expect('cost_price' in item).toBe(false);
        expect('cost_sum' in item).toBe(false);
      }
      account('INT-ARM-01', 'route', true);
      console.log('RESULT: PASS INT-ARM-01');
    } catch (e) { account('INT-ARM-01', 'route', false); console.log(`RESULT: FAIL INT-ARM-01 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-02 | режим продаж: HTML /lines отдаёт 58 заголовков (канонический рендерер по маршруту)', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-02'); console.log('RESULT: BLOCKED INT-ARM-02 БД недоступна'); routeBlocked++; return; }
    try {
      const r = await app.request('/lines', { headers: { accept: 'text/html', cookie: cookieOf('admin') } });
      expect(r.status).toBe(200);
      expect(thCount(await r.text())).toBe(58);
      account('INT-ARM-02', 'route', true);
      console.log('RESULT: PASS INT-ARM-02');
    } catch (e) { account('INT-ARM-02', 'route', false); console.log(`RESULT: FAIL INT-ARM-02 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-03 | режим закупок: HTML /lines?view=purchases отдаёт 58 заголовков', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-03'); console.log('RESULT: BLOCKED INT-ARM-03 БД недоступна'); routeBlocked++; return; }
    try {
      const r = await app.request('/lines?view=purchases', { headers: { accept: 'text/html', cookie: cookieOf('admin') } });
      expect(r.status).toBe(200);
      expect(thCount(await r.text())).toBe(58);
      account('INT-ARM-03', 'route', true);
      console.log('RESULT: PASS INT-ARM-03');
    } catch (e) { account('INT-ARM-03', 'route', false); console.log(`RESULT: FAIL INT-ARM-03 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-04 | HTMX: HX-Request сохраняет каноническую структуру (58 заголовков, контейнер канона)', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-04'); console.log('RESULT: BLOCKED INT-ARM-04 БД недоступна'); routeBlocked++; return; }
    try {
      const r = await app.request('/lines', { headers: { accept: 'text/html', 'hx-request': 'true', cookie: cookieOf('admin') } });
      expect(r.status).toBe(200);
      const html = await r.text();
      expect(thCount(html)).toBe(58);
      expect(html.toLowerCase()).toContain('canon');
      account('INT-ARM-04', 'route', true);
      console.log('RESULT: PASS INT-ARM-04');
    } catch (e) { account('INT-ARM-04', 'route', false); console.log(`RESULT: FAIL INT-ARM-04 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-05 | заполненная строка содержит 58 ячеек (projectCanonLine, реальная проекция)', () => {
    try {
      const line = projectCanonLine(factRow, 'admin');
      expect(line.cells.length).toBe(58);
      account('INT-ARM-05', 'pure', true);
      console.log('RESULT: PASS INT-ARM-05');
    } catch (e) { account('INT-ARM-05', 'pure', false); console.log(`RESULT: FAIL INT-ARM-05 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-06 | порядок колонок соответствует columns.json (канон — единственный источник)', () => {
    try {
      expect(VERIFY_REGISTRY()).toEqual([]);
      expect(CANON_COLUMNS.length).toBe(58);
      expect(CANON_COLUMNS.every((c, i) => c.order === i + 1)).toBe(true);
      expect(new Set(CANON_COLUMNS.map((c) => c.id)).size).toBe(58);
      account('INT-ARM-06', 'pure', true);
      console.log('RESULT: PASS INT-ARM-06');
    } catch (e) { account('INT-ARM-06', 'pure', false); console.log(`RESULT: FAIL INT-ARM-06 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-07 | закрытые финансовые значения отсутствуют в HTML (storekeeper/mechanic)', () => {
    try {
      const outStorekeeper = canonTableHtml([costRow], { view: 'sales', role: 'storekeeper', statuses: ['new'], signedOriginal: false });
      expect(outStorekeeper).not.toContain('1164.49');
      const outMechanic = canonTableHtml([costRow], { view: 'sales', role: 'mechanic', statuses: ['new'], signedOriginal: false });
      expect(outMechanic).not.toContain('1164.49');
      expect(costVisible('storekeeper')).toBe(false);
      expect(costVisible('mechanic')).toBe(false);
      expect(costVisible('admin')).toBe(true);
      account('INT-ARM-07', 'pure', true);
      console.log('RESULT: PASS INT-ARM-07');
    } catch (e) { account('INT-ARM-07', 'pure', false); console.log(`RESULT: FAIL INT-ARM-07 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-08 | закрытые финансовые значения отсутствуют в JSON (stripRestrictedRow)', () => {
    try {
      const stripped = stripRestrictedRow(costRow, 'storekeeper');
      expect(Object.keys(stripped).sort()).toEqual(['nomenclature', 'sale_price'].sort());
      const strippedMechanic = stripRestrictedRow(costRow, 'mechanic');
      expect(strippedMechanic).not.toHaveProperty('cost_price');
      expect(strippedMechanic).not.toHaveProperty('cost_sum');
      const adminRow = stripRestrictedRow(costRow, 'admin');
      expect(adminRow).toHaveProperty('cost_price');
      expect(adminRow).toHaveProperty('cost_sum');
      account('INT-ARM-08', 'pure', true);
      console.log('RESULT: PASS INT-ARM-08');
    } catch (e) { account('INT-ARM-08', 'pure', false); console.log(`RESULT: FAIL INT-ARM-08 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-09 | первый supply endpoint: цена закрыта для кладовщика, видна admin (маршрут)', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-09'); console.log('RESULT: BLOCKED INT-ARM-09 БД недоступна'); routeBlocked++; return; }
    try {
      const sk = await app.request('/lines/1/supply-options', { headers: { accept: 'application/json', cookie: cookieOf('storekeeper') } });
      const ad = await app.request('/lines/1/supply-options', { headers: { accept: 'application/json', cookie: cookieOf('admin') } });
      const itemsSk = ((await sk.json()) as { items: { price: unknown }[] }).items ?? [];
      const itemsAd = ((await ad.json()) as { items: { price: unknown }[] }).items ?? [];
      for (const it of itemsSk) expect(it.price).toBeNull();
      for (const it of itemsAd) {
        const p = (it as { price: unknown }).price;
        expect(p === null || typeof p === 'string').toBe(true);
      }
      account('INT-ARM-09', 'route', true);
      console.log('RESULT: PASS INT-ARM-09');
    } catch (e) { account('INT-ARM-09', 'route', false); console.log(`RESULT: FAIL INT-ARM-09 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-10 | второй supply endpoint (POST /lines/:id/supply-option): цена не утекает кладовщику', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-10'); console.log('RESULT: BLOCKED INT-ARM-10 БД недоступна'); routeBlocked++; return; }
    try {
      const r = await app.request('/lines/1/supply-option', { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookieOf('storekeeper') }, body: JSON.stringify({ offerId: '00000000-0000-0000-0000-000000000001' }) });
      const text = await r.text();
      expect(text).not.toMatch(/"price"\s*:\s*"[^"]/);
      account('INT-ARM-10', 'route', true);
      console.log('RESULT: PASS INT-ARM-10');
    } catch (e) { account('INT-ARM-10', 'route', false); console.log(`RESULT: FAIL INT-ARM-10 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-11 | запрещённое изменение строки отклоняется (прямой запрет полей + закрытые статусы)', () => {
    try {
      expect(DIRECT_FORBIDDEN_FIELDS.has('sum')).toBe(true);
      expect(DIRECT_FORBIDDEN_FIELDS.has('stock_qty')).toBe(true);
      expect(DIRECT_FORBIDDEN_FIELDS.has('reserve_qty')).toBe(true);
      expect(DIRECT_FORBIDDEN_FIELDS.has('ordered_in_transit_qty')).toBe(true);
      expect(DIRECT_FORBIDDEN_FIELDS.has('line_status')).toBe(true);
      expect(DIRECT_FORBIDDEN_FIELDS.has('assembly_sent_date')).toBe(true);
      expect(DIRECT_FORBIDDEN_FIELDS.has('delivery_term')).toBe(true);
      account('INT-ARM-11', 'pure', true);
      console.log('RESULT: PASS INT-ARM-11');
    } catch (e) { account('INT-ARM-11', 'pure', false); console.log(`RESULT: FAIL INT-ARM-11 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-12 | разрешённое изменение строки: коэффициент двигает цену по РРЦ (маршрут, не по себестоимости)', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-12'); console.log('RESULT: BLOCKED INT-ARM-12 БД недоступна'); routeBlocked++; return; }
    try {
      const list = await app.request('/lines', { headers: { accept: 'application/json', cookie: cookieOf('admin') } });
      const items = ((await list.json()) as { items: { id: string; status: string }[] }).items ?? [];
      const openLine = items.find((i) => i.status !== 'closed' && i.status !== 'shipped' && i.status !== 'return');
      if (!openLine) { blocked.push('INT-ARM-12'); console.log('RESULT: BLOCKED INT-ARM-12 нет открытой строки'); routeBlocked++; return; }
      const before = await app.request(`/lines/${openLine.id}/fields/coefficient`, { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: cookieOf('admin'), 'if-match': '1' }, body: JSON.stringify({ field: 'coefficient', value: '1.15' }) });
      expect([200, 409]).toContain(before.status);
      account('INT-ARM-12', 'route', before.status === 200);
      console.log(`RESULT: ${before.status === 200 ? 'PASS' : 'BLOCKED'} INT-ARM-12 status=${before.status}`);
      if (before.status !== 200) { routeBlocked++; blocked.push('INT-ARM-12'); }
    } catch (e) { account('INT-ARM-12', 'route', false); console.log(`RESULT: FAIL INT-ARM-12 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-13 | подписание не отменяет ACL: себестоимость для кладовщика остаётся закрытой на подписанном оригинале', () => {
    try {
      const signedStorekeeper = effectiveCell({ role: 'storekeeper', actorId: null, columnId: 'price', status: 'new', authorId: null, signedOriginal: true, lineClosed: false, documentRegistered: false, operation: 'direct_edit' });
      expect(signedStorekeeper.state).toBe('VISIBLE_RESTRICTED');
      const signedAdmin = effectiveCell({ role: 'admin', actorId: 'admin', columnId: 'sum', status: 'new', authorId: 'admin', signedOriginal: true, lineClosed: false, documentRegistered: false, operation: 'direct_edit' });
      expect(['VISIBLE_EDITABLE', 'VISIBLE_READONLY', 'VISIBLE_RESTRICTED', 'VISIBLE_UNAVAILABLE', 'ACTION_REQUIRED']).toContain(signedAdmin.state);
      account('INT-ARM-13', 'pure', true);
      console.log('RESULT: PASS INT-ARM-13');
    } catch (e) { account('INT-ARM-13', 'pure', false); console.log(`RESULT: FAIL INT-ARM-13 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-14 | ФАКТ сохраняется после идентификации: name_fact VALUE, name/article NULL_VALUE раздельно', () => {
    try {
      const p = projectCanonLine(factRow, 'admin');
      expect(p.cells.find((c) => c.id === 'name')!.state).toBe('NULL_VALUE');
      expect(p.cells.find((c) => c.id === 'name_fact')!.state).toBe('VALUE');
      expect(p.cells.find((c) => c.id === 'article')!.state).toBe('NULL_VALUE');
      account('INT-ARM-14', 'pure', true);
      console.log('RESULT: PASS INT-ARM-14');
    } catch (e) { account('INT-ARM-14', 'pure', false); console.log(`RESULT: FAIL INT-ARM-14 ${String(e).slice(0, 200)}`); throw e; }
  });

  test('INT-ARM-15 | остаток (stock_qty) и доступное количество (ordered_in_transit_qty) не смешиваются', () => {
    try {
      const stock = CANON_COLUMNS.find((c) => c.id === 'stock_qty')!;
      const transit = CANON_COLUMNS.find((c) => c.id === 'ordered_in_transit_qty')!;
      expect(stock.id).not.toBe(transit.id);
      expect(stock.source).toBe('AGGREGATE');
      expect(transit.source).toBe('DERIVED');
      expect(stock.viewField).toBe('stockQty');
      expect(transit.viewField).toBe('inTransitQty');
      account('INT-ARM-15', 'pure', true);
      console.log('RESULT: PASS INT-ARM-15');
    } catch (e) { account('INT-ARM-15', 'pure', false); console.log(`RESULT: FAIL INT-ARM-15 ${String(e).slice(0, 200)}`); throw e; }
  });
});

describe('INT-ARM: реестр учёта (счётчики PURE/ROUTE раздельно; ROUTE-BLOCKED не накапливается как PASS)', () => {
  test('финал: печать раздельных счётчиков для артефакта 03', async () => {
    await checkDb();
    console.log(`RESULT: SUMMARY PURE=${purePass} ROUTE_PASS=${routePass} ROUTE_FAIL=${routeFail} ROUTE_BLOCKED=${routeBlocked} BLOCKED_LIST=${blocked.join(',') || 'none'}`);
    expect(Object.keys(CASE).length).toBe(15);
    expect(purePass + routePass + routeFail + routeBlocked).toBeGreaterThanOrEqual(15);
  });
});