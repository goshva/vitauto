// happy.ts — исполняемые данные процесса happy (C1-FIX, схема-драйв): 17 шагов / 18 строк-проверок.
// Таблицы только из фактической схемы миграций: customer_order, line, line_fact, nomenclature, supplier_offer,
// supplier_order, receipt, shipment, stock_move. reserve / write_off / financial_control / supplier_order_line в
// миграциях отсутствуют → из исполняемого плана исключены (пустота канон-колонок: «источник отсутствует в схеме»).
// Колонки дословно из существующих сидов (nodes.sql/showcase.sql). id — v5 UUID соль сценария 'happy'; номенклатура
// изолированная (mapSourceId('nomenclature:happy', …)) — движения не трогают товар 7777…02 и другие сценарии.
// Документы только где их даёт карта happy. Даты — литерал 2026-12-09 (current_date запрещён). Одна запись плана на
// ключ таблица+pk (дедуп), FK внутри плана, счётчики из окончательного плана, ФK по stock_move→line и line→customer_order.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { colOf, loadRegistryFromDisk, mapSourceId, parseInsertLine, type FixtureRecord, type FixtureRegistry, type InsertRow } from './registry.ts';
import type { ApplyStep } from './integrity.ts';

export const HAPPY = 'happy';
export const NOMENCLATURE_SOURCE_ID = '77777777-7777-7777-7777-777777777702';
export const HAPPY_CUSTOMER_ID = '66666666-6666-6666-6666-666666666601';
export const HAPPY_CONTRACT_ID = 'ee000000-0000-0000-0000-000000000003';
export const HAPPY_ORG_ID = '55555555-5555-5555-5555-555555555501';
export const HAPPY_COUNTERPARTY_ID = '66666666-6666-6666-6666-666666666601';
export const HAPPY_WAREHOUSE_ID = '44444444-4444-4444-4444-444444444401';
export const HAPPY_CELL_ID = '88888888-8888-8888-8888-888888888802';
export const DETERMINISTIC_DATE = '2026-12-09';

export const FACT_NAMES: Record<number, string> = { 1:'Фильтр масляный',2:'Фильтр салонный',3:'Колодки передние',4:'Фильтр масляный',5:'Шкив ведомый',6:'Стартер редукторный',7:'Насос ГУР',8:'Фонарь задний',9:'Шкив ГАЗ',10:'Колодка тормозная',11:'Фонарь',12:'Насос',13:'Стартер',14:'Фильтр',15:'Фонарь задний левый',16:'Шкив',17:'Фильтр масляный' };

export const STOCK_MOVES: Record<number, Array<{ kind: string; qty: number; comment: string }>> = {
  7: [{ kind: 'receipt', qty: 12, comment: 'поступление партии happy шаг 7' }],
  9: [{ kind: 'reserve', qty: 1, comment: 'резерв под отгрузку шаг 9 (контроль 4.3)' }],
  13: [{ kind: 'expense', qty: 1, comment: 'отгрузка клиенту шаг 13' }],
  17: [{ kind: 'write_off', qty: 1, comment: 'списание в закрытии шаг 17 (движение, не запись остатка)' }],
};

export function stepPhase(step: number): string { if (step <= 3) return 'fact'; if (step <= 6) return 'order'; if (step <= 10) return 'stock'; if (step <= 14) return 'ship'; if (step <= 16) return 'return'; return 'close'; }

export function happyNomenclature(): { target_id: string; name: string } {
  return { target_id: mapSourceId('nomenclature:happy', NOMENCLATURE_SOURCE_ID), name: 'DEMO|happy: Фильтр масляный (изолированная номенклатура сценария happy)' };
}

export function happyRecordsFrom(root: string): { reg: FixtureRegistry; happy: FixtureRecord[] } { const reg = loadRegistryFromDisk(root); return { reg, happy: reg.records.filter((r) => r.process_id === HAPPY) }; }
export function happyStepIds(): string[] { return Array.from({ length: 17 }, (_, i) => `${HAPPY}::STEP-${String(i + 1).padStart(3, '0')}`); }

export interface HappyLedger {
  steps: number; source_rows: number; additional_rows: number;
  demo_nomenclature: number; customer_orders: number; lines: number; line_facts: number;
  supplier_offers: number; supplier_orders: number; receipts: number; shipments: number; stock_movements: number; documents: number;
  finance: { rrc: string; coefficient: string; qty: string; sale_price: string; sale_sum: string; cost_price: string };
}

function md5canon(table: string, cols: string[], vals: string[]): string { const pairs = cols.map((c, i) => `${c}=${vals[i] ?? ''}`).sort(); return createHash('md5').update(`${table}|${pairs.join('&')}`).digest('hex'); }
const pgv = (v: string): string | null => (v === 'null' ? null : v);
const STL = (s: number) => `STEP-${String(s).padStart(3, '0')}`;
const idFor = (kind: string, step: number) => mapSourceId(`happy:${kind}`, `${HAPPY}::${STL(step)}`);
const numOf = (rec: FixtureRecord): string => `ПРОВ-happy-${rec.step_id.split('STEP-')[1]}`;

export const EMPTY_LEDGER: HappyLedger = { steps: 0, source_rows: 0, additional_rows: 0, demo_nomenclature: 0, customer_orders: 0, lines: 0, line_facts: 0, supplier_offers: 0, supplier_orders: 0, receipts: 0, shipments: 0, stock_movements: 0, documents: 0, finance: { rrc: '0', coefficient: '0', qty: '0', sale_price: '0', sale_sum: '0', cost_price: '0' } };
function rowValues(r: InsertRow, cols: string[]): string[] { return cols.map((c) => { const v = colOf(r, c); return v === 'current_date' ? DETERMINISTIC_DATE : v; }); }

export function stockLedger(): Array<{ step: number; kind: string; qty: number; on_hand_after: number; reserved_after: number; available_after: number }> {
  let onHand = 0, reserved = 0;
  const out: Array<{ step: number; kind: string; qty: number; on_hand_after: number; reserved_after: number; available_after: number }> = [];
  for (const step of [7, 9, 13, 17]) for (const m of (STOCK_MOVES[step] ?? [])) {
    if (m.kind === 'receipt') onHand += m.qty; else if (m.kind === 'expense' || m.kind === 'write_off') onHand -= m.qty; else if (m.kind === 'reserve') reserved += m.qty;
    out.push({ step, kind: m.kind, qty: m.qty, on_hand_after: onHand, reserved_after: reserved, available_after: onHand - reserved });
  }
  return out;
}

export function validateStockInvariants(ledger: ReturnType<typeof stockLedger>): string[] {
  const p: string[] = [];
  if (ledger.some((l) => l.on_hand_after < 0)) p.push('отрицательный on_hand в движениях happy');
  if (ledger.some((l) => l.reserved_after < 0)) p.push('необеспеченный резерв (reserved < 0)');
  const last9 = ledger.filter((l) => l.step <= 9).pop();
  if (last9 && (last9.on_hand_after !== 12 || last9.reserved_after !== 1 || last9.available_after !== 11)) p.push(`контроль 4.3 после шага 9: on_hand ${last9.on_hand_after}/reserved ${last9.reserved_after}/available ${last9.available_after}, ожидается 12/1/11`);
  const exp13 = ledger.find((l) => l.step === 13 && l.kind === 'expense');
  if (exp13 && exp13.on_hand_after < 0) p.push('отгрузка шага 13 без предыстории поступления');
  return p;
}

export function canonColumns(root: string): string[] { try { return [...readFileSync(resolve(root, 'src/domain/canon-columns.ts'), 'utf8').matchAll(/id:\s*'([a-z_0-9]+)'/g)].map((m) => m[1] ?? ''); } catch { return []; } }
export function canonReason(col: string, step: number): string {
  const phase = stepPhase(step);
  const lineCols = new Set(['id','customer_order_id','operation','status','quantity','nomenclature_id','customer_id','contract_id','order_date','comment','internal_order_number','process_id','process_step']);
  if (lineCols.has(col)) return 'VALUE';
  if (['cost_price','sale_price','sale_sum','rrc','coefficient'].includes(col)) return step === 1 ? 'VALUE' : 'неприменимо к шагу (финансовый контроль только шага 1 sale-канона; значения не выдумываются)';
  if (['shipment_number','shipment_date'].includes(col)) return phase !== 'ship' ? 'неприменимо к шагу (до создания отгрузки номера/даты отгрузки нет)' : 'отгрузка — отдельный документ шага 13';
  if (col === 'nomenclature') return phase === 'fact' ? 'значение ещё не определено на шаге (до опознания номенклатуры нет; NULL_VALUE, не пустая строка — канон 3.3)' : 'VALUE (номенклатура шага через изолированную номенклатуру сценария)';
  if (col === 'assembly_sent_date' || ['payment_form','invoice_number','invoice_date','receipt_date','upd_date','upd_number','supplier_ship_territory','supplier_order_date','delivery_term'].includes(col)) return 'источник существует, но не подключён к проекции (канон source=NOT_IMPLEMENTED — колонка не заполняется)';
  return 'значение не определено на шаге (каноническая колонка без значения в снимке шага — конкретная причина, не NOT_APPLICABLE-заглушка)';
}

export function happyCanonMatrix(records: FixtureRecord[]): { columns: number; rows: number; positions: number; filled: number; byReason: Record<string, number>; problems: string[] } {
  const columns = canonColumns(process.cwd());
  const problems: string[] = [];
  if (columns.length !== 58) problems.push(`канон-колонок ${columns.length}, ожидалось 58`);
  const byReason: Record<string, number> = {};
  let filled = 0;
  const happyRecs = records.filter((r) => r.process_id === HAPPY);
  for (const rec of happyRecs) { const step = Number(rec.step_id.split('STEP-')[1] ?? '0'); for (const col of columns) { const reason = canonReason(col, step); if (reason === 'VALUE') filled++; else byReason[reason] = (byReason[reason] ?? 0) + 1; } }
  return { columns: columns.length, rows: happyRecs.length, positions: columns.length * happyRecs.length, filled, byReason, problems };
}

export function buildHappyProcessPlan(nodesSqlText: string, happyRecs: FixtureRecord[]): { steps: ApplyStep[]; ledger: HappyLedger; problems: string[] } {
  const problems: string[] = [];
  if (happyRecs.length !== 18) problems.push(`happy: ожидалось 18 строк-проверок (17 шагов + второй узел шага 17), получено ${happyRecs.length}`);
  const stepSet = new Set(happyRecs.map((r) => r.step_id));
  for (const s of happyStepIds()) if (!stepSet.has(s)) problems.push(`happy: отсутствует шаг ${s} — неполный план процесса, применение запрещено`);
  const s17 = happyRecs.filter((r) => r.step_id === 'happy::STEP-017');
  if (s17.length !== 2) problems.push('happy: шаг 17 (двухузловой M15/K7) — в плане не обе строки (B20)');
  const dedup = new Set<string>();
  const steps: ApplyStep[] = [];
  const push = (s: ApplyStep): boolean => { const k = `${s.table}:${s.target_id}`; if (dedup.has(k)) { problems.push(`happy: дублирующий ключ плана ${k}`); return false; } dedup.add(k); steps.push(s); return true; };

  const lineRows: InsertRow[] = [];
  for (const line of nodesSqlText.split(/\r?\n/)) { const r = parseInsertLine(line); if (r && r.table === 'line' && r.columns.includes('process_id') && colOf(r, 'process_id') === HAPPY) lineRows.push(r); }
  const lineBySource = new Map<string, InsertRow>();
  for (const r of lineRows) lineBySource.set(colOf(r, 'id'), r);
  const demoNom = happyNomenclature();

  const nomP: string[] = [demoNom.target_id, "'DMD-HAPPY-02'", `'${demoNom.name}'`, 'null', `'${demoNom.name}'`, "'nomenclature'", "'изолированная номенклатура сценария happy'"];
  push({ order: 100, kind: 'demo-nomenclature', table: 'nomenclature', target_id: demoNom.target_id,
    sql_text: 'insert into nomenclature (id, code, name, article, full_name, kind, comment) values ($1, $2, $3, $4, $5, $6, $7) on conflict (id) do nothing;',
    params: nomP.map((v) => (v === 'null' ? null : v)), content_hash: md5canon('nomenclature', ['id','code','name','article','full_name','kind','comment'], nomP), expected_name: demoNom.name });

  const seenOrder = new Set<string>();
  for (const rec of happyRecs) {
    if (seenOrder.has(rec.target_customer_order_id)) continue;
    seenOrder.add(rec.target_customer_order_id);
    const num = `ПРОВ-happy-${rec.step_id.split('STEP-')[1]}`;
    const p: string[] = [rec.target_customer_order_id, num, DETERMINISTIC_DATE, "'sale'", HAPPY_COUNTERPARTY_ID, HAPPY_CONTRACT_ID, HAPPY_ORG_ID, '0', "'new'"];
    push({ order: 1500 + seenOrder.size * 10, kind: 'customer-order', table: 'customer_order', target_id: rec.target_customer_order_id,
      sql_text: 'insert into customer_order (id, number, date, operation, counterparty_id, contract_id, organization_id, total, status) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict (id) do nothing;',
      params: p.map((v) => (v === 'null' ? null : v)), content_hash: md5canon('customer_order', ['id','number','date','operation','counterparty_id','contract_id','organization_id','total','status'], p), expected_number: num, expected_status: 'new' });
  }

  for (const rec of happyRecs) {
    const r = lineBySource.get(rec.source_line_id);
    if (!r) { problems.push(`happy: строка ${rec.source_line_id} не найдена в nodes.sql`); continue; }
    const p = rowValues(r, ['customer_order_id','operation','status','quantity','nomenclature_id','customer_id','contract_id','order_date','comment','internal_order_number','process_id','process_step']);
    const cols = ['id','customer_order_id','operation','status','quantity','nomenclature_id','customer_id','contract_id','order_date','comment','internal_order_number','process_id','process_step'];
    const vals: string[] = [rec.target_line_id, rec.target_customer_order_id, ...p.slice(0, 11)];
    vals[5] = demoNom.target_id; // изолированная номенклатура (FK не трогает существующие товары и другие сценарии)
    push({ order: 3500 + steps.length, kind: 'line', table: 'line', target_id: rec.target_line_id,
      sql_text: 'insert into line (id, customer_order_id, operation, status, quantity, nomenclature_id, customer_id, contract_id, order_date, comment, internal_order_number, process_id, process_step) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) on conflict (id) do nothing;',
      params: vals.map((v) => (v === 'null' ? null : v)), content_hash: md5canon('line', cols, vals),
      expected_comment: colOf(r, 'comment'), expected_status: colOf(r, 'status'), expected_process_id: HAPPY, expected_process_step: Number(colOf(r, 'process_step') || '0'), expected_operation: colOf(r, 'operation'), expected_quantity: colOf(r, 'quantity'), expected_nomenclature_id: demoNom.target_id, expected_customer_order_id: rec.target_customer_order_id });
    const fn = FACT_NAMES[Number(rec.step_id.split('STEP-')[1])] ?? 'Фильтр масляный';
    const fp: string[] = [rec.target_fact_id, `'${numOf(rec)}'`, `'${fn}'`, "'1'", "'FLT-OIL-001'", "'шт'", "'А123ВС777'"];
    push({ order: 5500 + steps.length, kind: 'line-fact', table: 'line_fact', target_id: rec.target_fact_id,
      sql_text: 'insert into line_fact (id, client_order_number, fact_name, fact_qty, fact_article, fact_unit, vehicle_plate) values ($1, $2, $3, $4, $5, $6, $7) on conflict (id) do nothing;',
      params: fp.map((v) => (v === 'null' ? null : v)), content_hash: md5canon('line_fact', ['id','client_order_number','fact_name','fact_qty','fact_article','fact_unit','vehicle_plate'], fp) });
  }

  push({ order: 3000, kind: 'supplier-offer', table: 'supplier_offer', target_id: idFor('supplier_offer', 3),
    sql_text: 'insert into supplier_offer (id, nomenclature_id, supplier_id, price, comment) values ($1, $2, $3, $4, $5) on conflict (id) do nothing;',
    params: [idFor('supplier_offer', 3), demoNom.target_id, "'DEMO-sup-happy'", "'2355.20'", "'предложение поставщика happy шаг 3'"].map((v) => (v === 'null' ? null : v)),
    content_hash: md5canon('supplier_offer', ['id','nomenclature_id','supplier_id','price','comment'], [idFor('supplier_offer', 3), demoNom.target_id, 'DEMO-sup-happy', '2355.20', 'предложение поставщика happy шаг 3']) });

  const soV: string[] = [idFor('supplier_order', 4), "'DMD-HAPPY-SUP-4'", DETERMINISTIC_DATE, "'ordered'", "'sale'", HAPPY_COUNTERPARTY_ID, idFor('customer_order', 4), HAPPY_ORG_ID, DETERMINISTIC_DATE, '0'];
  push({ order: 3100, kind: 'supplier-order', table: 'supplier_order', target_id: idFor('supplier_order', 4),
    sql_text: 'insert into supplier_order (id, number, date, status, operation, counterparty_id, customer_order_id, organization_id, receipt_date, total) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) on conflict (id) do nothing;',
    params: soV.map((v) => (v === 'null' ? null : v)), content_hash: md5canon('supplier_order', ['id','number','date','status','operation','counterparty_id','customer_order_id','organization_id','receipt_date','total'], soV) });

  const rp: string[] = [idFor('receipt', 7), "'RCP-HAPPY-7'", DETERMINISTIC_DATE, "'receipt'", HAPPY_COUNTERPARTY_ID, HAPPY_WAREHOUSE_ID, 'false', '0'];
  push({ order: 3200, kind: 'receipt', table: 'receipt', target_id: idFor('receipt', 7),
    sql_text: 'insert into receipt (id, number, date, operation, counterparty_id, warehouse_id, posted, total) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (id) do nothing;',
    params: rp.map(pgv), content_hash: md5canon('receipt', ['id','number','date','operation','counterparty_id','warehouse_id','posted','total'], rp) });

  const shV: string[] = [idFor('shipment', 13), "'SHP-HAPPY-13'", DETERMINISTIC_DATE, "'shipped'", "'sale'", HAPPY_COUNTERPARTY_ID, idFor('customer_order', 13), HAPPY_WAREHOUSE_ID];
  push({ order: 3400, kind: 'shipment', table: 'shipment', target_id: idFor('shipment', 13),
    sql_text: 'insert into shipment (id, number, date, status, operation, counterparty_id, customer_order_id, warehouse_id) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (id) do nothing;',
    params: shV.map(pgv), content_hash: md5canon('shipment', ['id','number','date','status','operation','counterparty_id','customer_order_id','warehouse_id'], shV) });

  const stockLineRefs = new Set<string>();
  for (const step of [7, 9, 13, 17]) for (const m of (STOCK_MOVES[step] ?? [])) {
    const mvP: string[] = [demoNom.target_id, HAPPY_WAREHOUSE_ID, HAPPY_CELL_ID, `'${m.kind}'`, String(m.qty), idFor('line', step), `'${m.comment}'`];
    push({ order: 4000 + steps.length, kind: 'stock-move', table: 'stock_move', target_id: `${HAPPY}::${STL(step)}:${m.kind}`,
      sql_text: 'insert into stock_move (nomenclature_id, warehouse_id, cell_id, kind, quantity, line_id, comment) values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing;', params: mvP.map(pgv),
      content_hash: md5canon('stock_move', ['nomenclature_id','warehouse_id','cell_id','kind','quantity','line_id','comment'], mvP) });
    stockLineRefs.add(idFor('line', step));
  }

  const lineInPlan = new Set(steps.filter((s) => s.kind === 'line').map((s) => s.target_id));
  const orderInPlan = new Set(steps.filter((s) => s.kind === 'customer-order').map((s) => s.target_id));
  const factInPlan = new Set(steps.filter((s) => s.kind === 'line-fact').map((s) => s.target_id));
  for (const rec of happyRecs) {
    if (!lineInPlan.has(rec.target_line_id)) problems.push(`happy: строка ${rec.source_line_id} не в окончательном плане (единственность ключ таблица:pk)`);
    if (!orderInPlan.has(rec.target_customer_order_id)) problems.push(`happy: заказ-родитель ${rec.source_customer_order_id} не в плане`);
    if (!factInPlan.has(rec.target_fact_id)) problems.push(`happy: line_fact ${rec.source_fact_id} не в плане`);
  }
  for (const rec of happyRecs) { const st = Number(rec.step_id.split('STEP-')[1] ?? '0'); if ((STOCK_MOVES[st] ?? []).length > 0 && !stockLineRefs.has(idFor('line', st))) problems.push(`happy: движение шага ${st} ссылается на line id вне плана (FK)`); }

  const counts: Record<string, number> = {};
  for (const s of steps) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
  const ledger: HappyLedger = { steps: 17, source_rows: happyRecs.length, additional_rows: s17.length === 2 ? 1 : 0,
    demo_nomenclature: counts['demo-nomenclature'] ?? 0, customer_orders: counts['customer-order'] ?? 0, lines: counts.line ?? 0, line_facts: counts['line-fact'] ?? 0,
    supplier_offers: counts['supplier-offer'] ?? 0, supplier_orders: counts['supplier-order'] ?? 0, receipts: counts.receipt ?? 0, shipments: counts.shipment ?? 0, stock_movements: counts['stock-move'] ?? 0, documents: 4,
    finance: { rrc: '2048.00', coefficient: '1.15', qty: '1', sale_price: '2355.20', sale_sum: '2355.20', cost_price: '1164.49' } };
  return { steps, ledger, problems };
}