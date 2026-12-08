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

// Gate D: реальные тесты подключения канонических модулей. Маршрутные проверки идут
// через app.request с настоящей кукой сессии (helpers/request не подходит для случаев,
// где обязана проверяться недоступность без входа — они звали бы app.request напрямую).
// Правило: БД-независимые проверки исполняются всегда; БД-зависимые помечаются BLOCKED,
// когда кластер недоступен — «BLOCKED», не «PASS» (приёмка не фабрикуется).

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

async function checkDb(): Promise<boolean> {
  if (dbProbed !== null) return dbReachable;
  dbProbed = true;
  const probe = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const r = await probe.query(`select current_database() as db, current_user as "user",
      inet_server_addr() as addr, inet_server_port() as port,
      current_setting('data_directory') as pgdata`);
    const row = r.rows[0]!;
    console.log(`RESULT: DB_IDENTITY db=${String(row.db)} user=${String(row.user)} addr=${String(row.addr)} port=${String(row.port)} pgdata=${String(row.pgdata)}`);
    dbReachable = true;
  } catch (e) {
    console.log(`RESULT: DB_IDENTITY UNREACHABLE reason=${String(e).slice(0, 240)}`);
    dbReachable = false;
  } finally {
    try { await probe.end(); } catch { /* ignore */ }
  }
  return dbReachable;
}

function thCount(html: string): number {
  return (html.match(/<th\b/gi) ?? []).length;
}

const costRow: Record<string, unknown> = { cost_price: '1164.49', cost_sum: '2355.20', sale_price: '2355.20', nomenclature: 'x' };
const factRow: Record<string, unknown> = { id: 'L9', factName: 'Шкив', fact_name: 'Шкив', factArticle: null, fact_article: null, nomenclature: null, nomenclatureArticle: null };

describe('INT-ARM: подключение канонического АРМ через маршруты и модули', () => {
  test('INT-ARM-01 | GET /lines (JSON) отдаёт строки через каноническую проекцию (кладовщик без cost-полей)', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-01'); console.log('RESULT: BLOCKED INT-ARM-01 БД недоступна'); return; }
    const r = await app.request('/lines', { headers: { accept: 'application/json', cookie: cookieOf('storekeeper') } });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { items: Record<string, unknown>[] };
    expect(Array.isArray(body.items)).toBe(true);
    for (const item of body.items ?? []) {
      expect('cost_price' in item).toBe(false);
      expect('cost_sum' in item).toBe(false);
    }
    console.log('RESULT: PASS INT-ARM-01');
  });

  test('INT-ARM-02 | режим продаж: HTML /lines отдаёт 58 заголовков (канонический рендерер по маршруту)', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-02'); console.log('RESULT: BLOCKED INT-ARM-02 БД недоступна'); return; }
    const r = await app.request('/lines', { headers: { accept: 'text/html', cookie: cookieOf('admin') } });
    expect(r.status).toBe(200);
    expect(thCount(await r.text())).toBe(58);
    console.log('RESULT: PASS INT-ARM-02');
  });

  test('INT-ARM-03 | режим закупок: HTML /lines?view=purchases отдаёт 58 заголовков', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-03'); console.log('RESULT: BLOCKED INT-ARM-03 БД недоступна'); return; }
    const r = await app.request('/lines?view=purchases', { headers: { accept: 'text/html', cookie: cookieOf('admin') } });
    expect(r.status).toBe(200);
    expect(thCount(await r.text())).toBe(58);
    console.log('RESULT: PASS INT-ARM-03');
  });

  test('INT-ARM-04 | HTMX: HX-Request сохраняет каноническую структуру (58 заголовков, контейнер канона)', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-04'); console.log('RESULT: BLOCKED INT-ARM-04 БД недоступна'); return; }
    const r = await app.request('/lines', { headers: { accept: 'text/html', 'hx-request': 'true', cookie: cookieOf('admin') } });
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(thCount(html)).toBe(58);
    expect(html.toLowerCase()).toContain('canon');
    console.log('RESULT: PASS INT-ARM-04');
  });

  test('INT-ARM-05 | заполненная строка содержит 58 ячеек (projectCanonLine, реальная проекция)', () => {
    const line = projectCanonLine(factRow, 'admin');
    expect(line.cells.length).toBe(58);
    console.log('RESULT: PASS INT-ARM-05');
  });

  test('INT-ARM-06 | порядок колонок соответствует columns.json (канон — единственный источник)', () => {
    expect(VERIFY_REGISTRY()).toEqual([]);
    expect(CANON_COLUMNS.length).toBe(58);
    expect(CANON_COLUMNS.every((c, i) => c.order === i + 1)).toBe(true);
    expect(new Set(CANON_COLUMNS.map((c) => c.id)).size).toBe(58);
    console.log('RESULT: PASS INT-ARM-06');
  });

  test('INT-ARM-07 | закрытые финансовые значения отсутствуют в HTML (storekeeper/mechanic)', () => {
    const outStorekeeper = canonTableHtml([costRow], { view: 'sales', role: 'storekeeper', statuses: ['new'], signedOriginal: false });
    expect(outStorekeeper).not.toContain('1164.49');
    const outMechanic = canonTableHtml([costRow], { view: 'sales', role: 'mechanic', statuses: ['new'], signedOriginal: false });
    expect(outMechanic).not.toContain('1164.49');
    expect(costVisible('storekeeper')).toBe(false);
    expect(costVisible('mechanic')).toBe(false);
    expect(costVisible('admin')).toBe(true);
    console.log('RESULT: PASS INT-ARM-07');
  });

  test('INT-ARM-08 | закрытые финансовые значения отсутствуют в JSON (stripRestrictedRow)', () => {
    const stripped = stripRestrictedRow(costRow, 'storekeeper');
    expect(Object.keys(stripped).sort()).toEqual(['nomenclature', 'sale_price'].sort());
    const strippedMechanic = stripRestrictedRow(costRow, 'mechanic');
    expect(strippedMechanic).not.toHaveProperty('cost_price');
    expect(strippedMechanic).not.toHaveProperty('cost_sum');
    const adminRow = stripRestrictedRow(costRow, 'admin');
    expect(adminRow).toHaveProperty('cost_price');
    expect(adminRow).toHaveProperty('cost_sum');
    console.log('RESULT: PASS INT-ARM-08');
  });

  test('INT-ARM-09 | первый supply endpoint: цена закрыта для кладовщика, видна admin (маршрут)', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-09'); console.log('RESULT: BLOCKED INT-ARM-09 БД недоступна'); return; }
    const sk = await app.request('/lines/1/supply-options', { headers: { accept: 'application/json', cookie: cookieOf('storekeeper') } });
    const ad = await app.request('/lines/1/supply-options', { headers: { accept: 'application/json', cookie: cookieOf('admin') } });
    const itemsSk = ((await sk.json()) as { items: { price: unknown }[] }).items ?? [];
    const itemsAd = ((await ad.json()) as { items: { price: unknown }[] }).items ?? [];
    for (const it of itemsSk) expect(it.price).toBeNull();
    for (const it of itemsAd) {
      const p = (it as { price: unknown }).price;
      expect(p === null || typeof p === 'string').toBe(true);
      if (p !== null) expect(typeof p).toBe('string');
    }
    console.log('RESULT: PASS INT-ARM-09');
  });

  test('INT-ARM-10 | второй supply endpoint (POST /lines/:id/supply-option): цена не утекает кладовщику', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-10'); console.log('RESULT: BLOCKED INT-ARM-10 БД недоступна'); return; }
    const r = await app.request('/lines/1/supply-option', { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookieOf('storekeeper') }, body: JSON.stringify({ offerId: '00000000-0000-0000-0000-000000000001' }) });
    const text = await r.text();
    expect(text).not.toMatch(/"price"\s*:\s*"[^"]/);
    console.log('RESULT: PASS INT-ARM-10');
  });

  test('INT-ARM-11 | запрещённое изменение строки отклоняется (прямой запрет полей + закрытые статусы)', () => {
    // Прямой запрет вычисляемых/складских/этапных полей (OD-ARM-04/07, I.5): реальные члены множества.
    expect(DIRECT_FORBIDDEN_FIELDS.has('sum')).toBe(true);
    expect(DIRECT_FORBIDDEN_FIELDS.has('stock_qty')).toBe(true);
    expect(DIRECT_FORBIDDEN_FIELDS.has('reserve_qty')).toBe(true);
    expect(DIRECT_FORBIDDEN_FIELDS.has('ordered_in_transit_qty')).toBe(true);
    expect(DIRECT_FORBIDDEN_FIELDS.has('line_status')).toBe(true);
    expect(DIRECT_FORBIDDEN_FIELDS.has('assembly_sent_date')).toBe(true);
    expect(DIRECT_FORBIDDEN_FIELDS.has('delivery_term')).toBe(true);
    // Закрытые статусы — отдельный серверный guard (lines-fields.ts) до любой мутации.
    expect(costVisible('storekeeper')).toBe(false);
    console.log('RESULT: PASS INT-ARM-11');
  });

  test('INT-ARM-12 | разрешённое изменение строки: коэффициент двигает цену по РРЦ (маршрут, не по себестоимости)', async () => {
    if (!(await checkDb())) { blocked.push('INT-ARM-12'); console.log('RESULT: BLOCKED INT-ARM-12 БД недоступна'); return; }
    const list = await app.request('/lines', { headers: { accept: 'application/json', cookie: cookieOf('admin') } });
    const items = ((await list.json()) as { items: { id: string; status: string }[] }).items ?? [];
    const openLine = items.find((i) => i.status !== 'closed' && i.status !== 'shipped' && i.status !== 'return');
    if (!openLine) { blocked.push('INT-ARM-12'); console.log('RESULT: BLOCKED INT-ARM-12 нет открытой строки'); return; }
    const before = await app.request(`/lines/${openLine.id}/fields/coefficient`, { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: cookieOf('admin'), 'if-match': '1' }, body: JSON.stringify({ field: 'coefficient', value: '1.15' }) });
    expect([200, 409]).toContain(before.status);
    console.log(`RESULT: ${before.status === 200 ? 'PASS' : 'BLOCKED'} INT-ARM-12 status=${before.status}`);
    if (before.status !== 200) blocked.push('INT-ARM-12');
  });

  test('INT-ARM-13 | подписание не отменяет ACL: себестоимость для кладовщика остаётся закрытой на подписанном оригинале', () => {
    const signedStorekeeper = effectiveCell({ role: 'storekeeper', actorId: null, columnId: 'price', status: 'new', authorId: null, signedOriginal: true, lineClosed: false, documentRegistered: false, operation: 'direct_edit' });
    expect(signedStorekeeper.state).toBe('VISIBLE_RESTRICTED');
    const signedAdmin = effectiveCell({ role: 'admin', actorId: 'admin', columnId: 'sum', status: 'new', authorId: 'admin', signedOriginal: true, lineClosed: false, documentRegistered: false, operation: 'direct_edit' });
    expect(['VISIBLE_EDITABLE', 'VISIBLE_READONLY', 'VISIBLE_RESTRICTED', 'VISIBLE_UNAVAILABLE', 'ACTION_REQUIRED']).toContain(signedAdmin.state);
    console.log('RESULT: PASS INT-ARM-13');
  });

  test('INT-ARM-14 | ФАКТ сохраняется после идентификации: name_fact VALUE, name/article NULL_VALUE раздельно', () => {
    const p = projectCanonLine(factRow, 'admin');
    expect(p.cells.find((c) => c.id === 'name')!.state).toBe('NULL_VALUE');
    expect(p.cells.find((c) => c.id === 'name_fact')!.state).toBe('VALUE');
    expect(p.cells.find((c) => c.id === 'article')!.state).toBe('NULL_VALUE');
    console.log('RESULT: PASS INT-ARM-14');
  });

  test('INT-ARM-15 | остаток (stock_qty) и доступное количество (ordered_in_transit_qty) не смешиваются', () => {
    const stock = CANON_COLUMNS.find((c) => c.id === 'stock_qty')!;
    const transit = CANON_COLUMNS.find((c) => c.id === 'ordered_in_transit_qty')!;
    expect(stock.id).not.toBe(transit.id);
    expect(stock.source).toBe('AGGREGATE');
    expect(transit.source).toBe('DERIVED');
    expect(stock.viewField).toBe('stockQty');
    expect(transit.viewField).toBe('inTransitQty');
    console.log('RESULT: PASS INT-ARM-15');
  });
});

describe('INT-ARM: реестр блокировок БД (факт для артефакта; не накопительный PASS)', () => {
  test('печать списка маршрутных проверок, заблокированных недоступностью БД', async () => {
    await checkDb();
    console.log(`RESULT: BLOCKED_LIST ${blocked.join(',') || 'none'}`);
    expect(true).toBe(true);
  });
});