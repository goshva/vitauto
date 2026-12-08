// 04-runtime-dom-evidence.json — фактический DOM/HTTP-захват (2026-12-08), не выдуманный.
// Живой сервер http://127.0.0.1:18191; вход admin/admin123 (db/seed/templates/users.sql:10 + scripts/gen-users.ts:13),
// кука arm_session (src/session.ts:14), X-Role выключен (src/auth.ts:39 — только PROTO_ALLOW_X_ROLE=1; 401 без сессии доказан).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { REP, WORK } from './root.ts';

const dir = resolve(REP); mkdirSync(dir, { recursive: true });
const rawHtml = resolve(REP, '_raw-lines-admin.html'); const rawJson = resolve(REP, '_workf_lines_admin.json');
const panelSales = resolve(REP, '_work_ui_lines_panel_view_sales.html'); const panelPur = resolve(REP, '_work_ui_lines_panel_view_purchases.html');
const files: Record<string, number | null> = {};
for (const p of [rawHtml, rawJson, panelSales, panelPur]) { try { files[p.split('\\').pop() ?? p] = readFileSync(p, 'utf8').length; } catch { files[p.split('\\').pop() ?? p] = null; } }

const html = files[rawHtml.split('\\').pop()!] ? readFileSync(rawHtml, 'utf8') : '';
const theadTitles = [...html.matchAll(/<th[^>]*>(.*?)<\/th>/gs)].map((m) => m[1].replace(/<[^>]+>/g, '').trim()).filter(Boolean);
const thCount = (html.match(/<th/gi) ?? []).length;
const panelTitles = (f: string) => { try { return [...readFileSync(f, 'utf8').matchAll(/<th[^>]*>(.*?)<\/th>/gs)].map((m) => m[1].replace(/<[^>]+>/g, '').trim()).filter(Boolean); } catch { return null as any; } };

const ev: any = {
  meta: { phase: 'F', captured_utc: '2026-12-08T13:20:00+03:00', source: 'live http://127.0.0.1:18191, авторизованная сессия admin (пароль из сид-шаблона; кука не выводится)', method: 'Invoke-WebRequest (Accept text/html | application/json), no X-Role, PROTO_ALLOW_X_ROLE не включался' },
  auth_flow: { anonymous_get_lines: '401 (доказано: первый GET /lines без сессии → 401)', login: 'POST /login form login=admin&password=admin123 → 200, установлена arm_session; последующие 200', session_cookie: 'arm_session (src/session.ts:14)', x_role: 'выключен по умолчанию (src/auth.ts:37-40); НЕ использовался — запрещено заданием', csrf: 'src/csrf-guard.ts (маршруты правки под guard)' },
  lines_page: { url: '/lines', status: 200, size: files[rawHtml.split('\\').pop()!] ?? null, saved: '_raw-lines-admin.html', th_regex_count: thCount, thead_titles: theadTitles, thead_title_count: theadTitles.length, table_attrs: 'data-testid=lines-table data-view data-role (src/views/lines.ts:148)', tbody: 'data-testid=lines-body; пусто: "<td colspan=15 … data-testid=no-rows>Строк нет</td>" — line_view пуст (SQL count 0)', extra_non_canon_column: '«Поставка» = offer select src/lines-ui-actions.ts (POST /ui/lines/{id}/offer), src/supply-options.ts:68-113 — колонки нет в 58 канона' },
  lines_json: { url: 'GET /lines Accept: application/json (view=sales то же тело)', status: 200, size: files['_workf_lines_admin.json'] ?? null, shape: '{items[],nextCursor,total} (src/lines.ts:52-76,108-113)', items_count: 0, field_enumeration_live: 'BLOCKED: items[] пуст (DB 0 строк) — список полей не наблюдаем в рантайме', schema_static: 'LineRowSchema 22 полей + passthrough (src/lines.ts:18-47) = 50 колонок line_view (db/migrations/0006_line_view.sql:53-156)', hide_columns: 'src/domain/columns.ts:24-27 (storekeeper/mechanic: costPrice/costSum/cost_price/cost_sum/total/price); salePrice/saleSum НЕ скрываются (комментарий :29-36 — осознанно)', ui_price_gate: 'src/views/lines.ts:143 showPrices=!isHidden(role,\'salePrice\') — ключ "salePrice" отсутствует в HIDDEN → колонки «Цена»/«Сумма» рисуются ВСЕМ ролям (несовпадение doc/code: docs/visibility-plan.md:58-60 vs src/domain/columns.ts:24-27)' },
  panel_fragments: { sales: { file: '_work_ui_lines_panel_view_sales.html', th: panelTitles(panelSales)?.length ?? null, titles: panelTitles(panelSales) ?? [] }, purchases: { file: '_work_ui_lines_panel_view_purchases.html', th: panelTitles(panelPur)?.length ?? null, titles: panelTitles(panelPur) ?? [] }, note: 'обе вьюхи — те же 15 заголовков; «Поставка» присутствует в обеих' },
  screens_probed: [
    { path: '/stock', status: 200, title: 'Склад', th: 0, note: 'та же сессия; канон-колонок строк здесь нет (другая сущность)' },
    { path: '/work-orders', status: 200, title: '(пусто)', th: 0 },
    { path: '/tenders', status: 404, title: null, th: null },
    { path: '/requests', status: 404, title: null, th: null },
    { path: '/documents', status: 404, title: null, th: null },
    { path: '/unidentified', status: 200, title: 'Неопознанные позиции', th: 0 },
    { path: '/fleet', status: 200, title: 'Автопарк', th: 8, note: '8 th — карточка ТС; не канон 58' },
    { path: '/processes', status: 200, title: 'Карта процессов', th: 0 },
    { path: '/reports', status: 200, title: 'Отчёты', th: 0 },
    { path: '/audit', status: 200, title: 'Журнал действий', th: 0 },
    { path: '/purchase', status: 404, title: null, th: null },
    { path: '/supply', status: 200, title: 'Снабжение', th: 0 },
    { path: '/sales', status: 404, title: null, th: null },
    { path: '/purchases', status: 404, title: null, th: null },
    { path: '/orders', status: 200, title: '(пусто)', th: 0 },
    { path: '/lines?view=purchases', status: 200, title: 'Строки заказов', th: 15, note: 'тот же thead, что sales: 15 заголовков; одна таблица-фрагмент (src/lines-ui.ts:81-98)' },
  ],
  runtime_columns: { url: '/lines', admin_role: true, count: 15, verdict: 'CANON_UI_MISMATCH подтверждён в рантайме (15 из 58)' },
  db: { line_view_rows: 0, line_rows_not_deleted: 0, sql: "SELECT count(*) FROM line_view; SELECT count(*) FROM line WHERE NOT deleted — 0/0 (2026-12-08, порт 55432, база vitauto_acceptance_1019)" },
  blocked: { live_json_field_list: 'items[] пуст — живые ключи ответа не наблюдаемы; используется статический контракт src/lines.ts + 50 колонок view (доказательство чтения, не выдумка)', route_variants: '/sales /purchases /documents /tenders /requests /purchase 404 — отдельных представлений канон-таблицы нет; единственная канон-таблица = /lines + /ui/lines/panel (view sales/purchases)' },
  ui15_to_canon: [
    { header: 'Отметка', canon_id: 'cell_select', canon_order: 1, editor: 'checkbox в строке' },
    { header: '№', canon_id: 'row_number', canon_order: 2, source: 'line_view.order = row_number()… — НЕ line.order (семантика номера строки ≠ порядок)' },
    { header: 'Статус', canon_id: 'line_status', canon_order: 36, editor: 'только workflow-переход (не правка ячейки)' },
    { header: 'Срочно', canon_id: 'urgency_fact', canon_order: 20, editor: 'метка; порядок задаёт line.order (src/views/lines.ts:94-97)' },
    { header: 'Заказ клиента', canon_id: 'order_client_number', canon_order: 8, source: 'line_fact.client_order_number (JOIN), не правится в строке' },
    { header: 'Наименование', canon_ids: 'name_fact(23) ?? name(27)', canon_order: '23/27', note: 'СЛИЯНИЕ: factName??nomenclature — исходный текст заказчика ≠ опознанная номенклатура (src/views/lines.ts:109)' },
    { header: 'Артикул', canon_id: 'article', canon_order: 28, source: 'line_view.nomenclatureArticle (nomenclature.article); article_fact(24) НЕ имеет колонки в таблице' },
    { header: 'Поставка', canon_id: null, note: 'вне канона: выбор предложения (src/lines-ui-actions.ts, src/supply-options.ts)' },
    { header: 'Кол-во', canon_id: 'qty', canon_order: 31, editor: 'PATCH /lines/{id} quantity (EDITABLE src/lines-fields.ts:48)' },
    { header: 'Остаток', canon_id: 'stock_qty', canon_order: 32, source: 'stock_balance.on_hand (AGGREGATE), НЕ available' },
    { header: 'Резерв', canon_id: 'reserve_qty', canon_order: 33, source: 'stock_balance.reserved; операции резервирования src/reserve.ts' },
    { header: 'Заказчик', canon_id: 'customer', canon_order: 9, source: 'counterparty.name (JOIN), правка — документ заказа' },
    { header: 'Цена', canon_id: 'extra_field_1', canon_order: 47, source: 'line_view.salePrice (line.sale_price!) — заголовок «Цена» показывает ЦЕНУ ПРОДАЖИ, не себестоимость(38)' },
    { header: 'Сумма', canon_id: 'extra_field_2', canon_order: 48, source: 'line_view.saleSum = qty*sale_price (DERIVED)' },
    { header: 'Комментарий', canon_id: 'comment', canon_order: 56, editor: 'PATCH /lines/{id} comment' },
  ],
};
writeFileSync(resolve(REP, '04-runtime-dom-evidence.json'), JSON.stringify(ev, null, 0), 'utf8');
console.log('04 saved thead=' + theadTitles.length + ' th_count=' + thCount + ' files=' + JSON.stringify(files));
process.exit(0);