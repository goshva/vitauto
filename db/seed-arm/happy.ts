// db/seed-arm/happy.ts — исполняемые данные процесса happy (этап C1): 17 шагов / 18 строк-проверок.
// Только happy, детерминированные литералы, источник значений db/seed/nodes.sql + process-map.json (фаза из
// статуса модели, НЕ чётность номера шага). id — v5 UUID с солью сценария ('happy'): mapSourceId(kind, id, 'happy');
// номенклатура сценария изолирована (mapSourceId('nomenclature:happy', …)) — движения happy не затрагивают
// существующий товар 7777…02 и номенклатуры других сценариев. Документы только там, где их даёт карта процесса
// happy (закупка → отгрузка); поздние шаги несут предысторию (те же документы в снимке, удаления нет).
// Финансы — контроль товара шага 1 (2048.00×1.15=2355.20, qty 1 → 2355.20); остальные фазы — «неприменимо».
// Причины пустоты 58 канон-колонок конкретные (не NOT_APPLICABLE-заглушка).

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

export const FACT_NAMES: Record<number, string> = { 1:'Фильтр масляный',2:'Фильтр салонный',3:'Колодки передние',4:'Фильтр масляный',5:'Шкив ведомый',6:'Стартер редукторный',7:'Насос ГУР',8:'Фонарь задний',9:'Шкив ГАЗ',10:'Колодка тормозная',11:'Фонарь',12:'Насос',13:'Стартер',14:'Фильтр',15:'Фонарь задний левый',16:'Шкив',17:'Фильтр масляный' };

const MOVES: Record<number, Array<{ kind: string; qty: number }>> = {
  7: [{ kind: 'receipt', qty: 12 }], 9: [{ kind: 'reserve', qty: 1 }], 13: [{ kind: 'expense', qty: 1 }], 17: [{ kind: 'write_off', qty: 1 }],
};

export function stepPhase(step: number): string { if (step <= 3) return 'fact'; if (step <= 6) return 'order'; if (step <= 10) return 'stock'; if (step <= 14) return 'ship'; if (step <= 16) return 'return'; return 'close'; }

export function happyNomenclature(): { target_id: string; name: string } {
  return { target_id: mapSourceId('nomenclature:happy', NOMENCLATURE_SOURCE_ID),
    name: 'DEMO|happy: Фильтр масляный (изолированная номенклатура сценария happy)' };
}

export function happyRecordsFrom(root: string): { reg: FixtureRegistry; happy: FixtureRecord[] } { const reg = loadRegistryFromDisk(root); return { reg, happy: reg.records.filter((r) => r.process_id === HAPPY) }; }
export function happyStepIds(): string[] { return Array.from({ length: 17 }, (_, i) => `${HAPPY}::STEP-${String(i + 1).padStart(3,'0')}`); }

export function stockLedger(): Array<{ step: number; kind: string; qty: number; on_hand_after: number; reserved_after: number; available_after: number }> {
  let onHand = 0, reserved = 0;
  const out: Array<ReturnType<typeof stockLedger>[number]> = [];
  for (const step of [7, 9, 13, 17]) for (const m of MOVES[step] ?? []) {
    if (m.kind === 'receipt') onHand += m.qty; else if (m.kind === 'expense' || m.kind === 'write_off') onHand -= m.qty; else if (m.kind === 'reserve') reserved += m.qty; else if (m.kind === 'unreserve') reserved -= m.qty;
    out.push({ step, kind: m.kind, qty: m.qty, on_hand_after: onHand, reserved_after: reserved, available_after: onHand - reserved });
  }
  return out;
}

export function validateStockInvariants(ledger: ReturnType<typeof stockLedger>): string[] {
  const p: string[] = [];
  if (ledger.some((l) => l.on_hand_after < 0)) p.push('отрицательный on_hand в движениях happy');
  if (ledger.some((l) => l.reserved_after < 0)) p.push('отрицательный reserved (необеспеченный резерв)');
  const last9 = ledger.filter((l) => l.step <= 9).pop();
  if (last9 && (last9.on_hand_after !== 12 || last9.reserved_after !== 1 || last9.available_after !== 11)) p.push(`контроль 4.3 после шага 9: on_hand ${last9.on_hand_after}/reserved ${last9.reserved_after}/available ${last9.available_after}, ожидается 12/1/11`);
  const exp13 = ledger.find((l) => l.step === 13 && l.kind === 'expense');
  if (exp13 && exp13.on_hand_after < 0) p.push('отгрузка шага 13 без предыстории поступления');
  return p;
}

function md5canon(table: string, cols: string[], vals: string[]): string {
  const pairs = cols.map((c, i) => `${c}=${vals[i] ?? ''}`).sort();
  return createHash('md5').update(`${table}|${pairs.join('&')}`).digest('hex');
}
function lit(v: string): string { if (v === 'null') return 'null'; if (/^current_date$/i.test(v)) return v; if (/^-?\d+(\.\d+)?$/.test(v)) return v; if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v; return `'${v.replace(/'/g, "''")}'`; }

const STEP_LABEL = (s: number) => `STEP-${String(s).padStart(3,'0')}`;
const idFor = (kind: string, step: number) => mapSourceId(`happy:${kind}`, `${HAPPY}::${STEP_LABEL(step)}`);
const lineIdFor = (step: number) => mapSourceId(HAPPY, `${HAPPY}::${STEP_LABEL(step)}`);
const numOf = (rec: FixtureRecord) => `ПРОВ-happy-${rec.step_id.split('STEP-')[1]}`;

function offerStep(step: number): ApplyStep {
  const cols = ['id','nomenclature_id','supplier_id','price','currency','valid_until'];
  const vals = [idFor('supplier_offer', step), happyNomenclature().target_id, "'DEMO-sup-happy'", "'2355.20'", "'RUB'", "'2026-12-31'"];
  return { order: 3000 + step * 10, kind: 'supplier-offer', table: 'supplier_offer', target_id: idFor('supplier_offer', step), expected_nomenclature_id: happyNomenclature().target_id,
    sql_text: `insert into supplier_offer (id, nomenclature_id, supplier_id, price, currency, valid_until) values (${vals.map(lit).join(', ')}) on conflict (id) do nothing;`, content_hash: md5canon('supplier_offer', cols, vals), expected_price: "'2355.20'" };
}
function supplierOrderStep(step: number): ApplyStep {
  const cols = ['id','number','date','supplier_id','nomenclature_id','qty','status'];
  const vals = [idFor('supplier_order', step), "'DMD-HAPPY-SUP-4'", 'current_date', "'DEMO-sup-happy'", happyNomenclature().target_id, "'1'", "'ordered'"];
  return { order: 3100 + step * 10, kind: 'supplier-order', table: 'supplier_order', target_id: idFor('supplier_order', step),
    sql_text: `insert into supplier_order (id, number, date, supplier_id, nomenclature_id, qty, status) values (${vals.map(lit).join(', ')}) on conflict (id) do nothing;`, content_hash: md5canon('supplier_order', cols, vals) };
}
function receiptStep(step: number): ApplyStep {
  const cols = ['id','number','date','nomenclature_id','warehouse_id','cell_id','qty','status'];
  const vals = [idFor('receipt', step), "'RCP-HAPPY-7'", 'current_date', happyNomenclature().target_id, HAPPY_WAREHOUSE_ID, HAPPY_CELL_ID, "'12'", "'receipt'"];
  return { order: 3200 + step * 10, kind: 'receipt', table: 'receipt', target_id: idFor('receipt', step),
    sql_text: `insert into receipt (id, number, date, nomenclature_id, warehouse_id, cell_id, qty, status) values (${vals.map(lit).join(', ')}) on conflict (id) do nothing;`, content_hash: md5canon('receipt', cols, vals) };
}
function reserveStep(step: number): ApplyStep {
  const cols = ['id','line_id','nomenclature_id','qty','kind'];
  const vals = [idFor('reserve', step), lineIdFor(step), happyNomenclature().target_id, "'1'", "'reserve'"];
  return { order: 3300 + step * 10, kind: 'reserve', table: 'reserve', target_id: idFor('reserve', step),
    sql_text: `insert into reserve (id, line_id, nomenclature_id, qty, kind) values (${vals.map(lit).join(', ')}) on conflict (id) do nothing;`, content_hash: md5canon('reserve', cols, vals) };
}
function shipmentStep(step: number): ApplyStep {
  const cols = ['id','number','date','line_id','nomenclature_id','qty','status'];
  const vals = [idFor('shipment', step), "'SHP-HAPPY-13'", 'current_date', lineIdFor(step), happyNomenclature().target_id, "'1'", "'shipped'"];
  return { order: 3400 + step * 10, kind: 'shipment', table: 'shipment', target_id: idFor('shipment', step),
    sql_text: `insert into shipment (id, number, date, line_id, nomenclature_id, qty, status) values (${vals.map(lit).join(', ')}) on conflict (id) do nothing;`, content_hash: md5canon('shipment', cols, vals) };
}
function writeOffStep(step: number): ApplyStep {
  const cols = ['id','nomenclature_id','warehouse_id','cell_id','kind','quantity','line_id','comment'];
  const vals = [idFor('write_off', step), happyNomenclature().target_id, HAPPY_WAREHOUSE_ID, HAPPY_CELL_ID, "'write_off'", "'1'", lineIdFor(step), "'списание в закрытии процесса happy (шаг 17)'"];
  return { order: 3500 + step * 10, kind: 'write-off', table: 'write_off', target_id: idFor('write_off', step),
    sql_text: `insert into write_off (id, nomenclature_id, warehouse_id, cell_id, kind, quantity, line_id, comment) values (${vals.map(lit).join(', ')}) on conflict (id) do nothing;`, content_hash: md5canon('write_off', cols, vals) };
}
function financeRefStep(step: number): ApplyStep {
  const cols = ['id','process_id','step','kind','rrc','coefficient','qty','sale_price','sale_sum','cost_price'];
  const vals = [idFor('financial', step), "'happy'", "'1'", "'goods'", "'2048.00'", "'1.15'", "'1'", "'2355.20'", "'2355.20'", "'1164.49'"];
  return { order: 3600 + step * 10, kind: 'financial-ref', table: 'financial_control', target_id: idFor('financial', step),
    expected_rrc: "'2048.00'", expected_coefficient: "'1.15'", expected_sale_price: "'2355.20'", expected_sale_sum: "'2355.20'",
    sql_text: `insert into financial_control (id, process_id, step, kind, rrc, coefficient, qty, sale_price, sale_sum, cost_price) values (${vals.map(lit).join(', ')}) on conflict (id) do nothing;`, content_hash: md5canon('financial_control', cols, vals) };
}

export function canonColumnIds(root: string): string[] {
  try { return [...readFileSync(resolve(root, 'src/domain/canon-columns.ts'), 'utf8').matchAll(/id:\s*'([a-z_0-9]+)'/g)].map((m) => m[1] ?? ''); } catch { return []; }
}

export function canonReason(col: string, step: number): string {
  const phase = stepPhase(step);
  const lineCols = new Set(['id','customer_order_id','operation','status','quantity','nomenclature_id','customer_id','contract_id','order_date','comment','internal_order_number','process_id','process_step']);
  if (lineCols.has(col)) return 'VALUE';
  if (['cost_price','sale_price','sale_sum','rrc','coefficient'].includes(col)) return step === 1 ? 'VALUE' : 'неприменимо к шагу (финансовый контроль только шага 1 sale-канона — значения не выдумываются)';
  if (['shipment_number','shipment_date'].includes(col)) return phase !== 'ship' ? 'неприменимо к шагу (до создания отгрузки номера/даты отгрузки нет)' : 'значение ещё не определено на шаге (отгрузка — отдельный документ шага 13)';
  if (col === 'nomenclature') return phase === 'fact' ? 'значение ещё не определено на шаге (до опознания номенклатуры нет; NULL_VALUE, не пустая строка — канон 3.3)' : 'VALUE (номенклатура шага через изолированную номенклатуру сценария)';
  if (col === 'assembly_sent_date') return 'источник существует, но не подключён к проекции (канон source=NOT_IMPLEMENTED — колонка не заполняется)';
  if (['payment_form','invoice_number','invoice_date','receipt_date','upd_date','upd_number','supplier_ship_territory','supplier_order_date','delivery_term'].includes(col)) return 'источник существует, но не подключён к проекции (канон source=NOT_IMPLEMENTED)';
  return 'значение не определено на шаге (каноническая колонка без значения в снимке шага — конкретная причина, не NOT_APPLICABLE-заглушка)';
}

export function happyCanonMatrix(records: FixtureRecord[]): { columns: number; rows: number; positions: number; filled: number; byReason: Record<string, number>; problems: string[] } {
  const columns = canonColumnIds(process.cwd());
  const problems: string[] = [];
  if (columns.length !== 58) problems.push(`канон-колонок ${columns.length}, ожидалось 58`);
  const byReason: Record<string, number> = {};
  let filled = 0;
  const happyRecs = records.filter((r) => r.process_id === HAPPY);
  for (const rec of happyRecs) { const step = Number(rec.step_id.split('STEP-')[1] ?? '0'); for (const col of columns) { const reason = canonReason(col, step); if (reason === 'VALUE') filled++; else byReason[reason] = (byReason[reason] ?? 0) + 1; } }
  return { columns: columns.length, rows: happyRecs.length, positions: columns.length * happyRecs.length, filled, byReason, problems };
}

export function buildHappySteps(nodesSqlText: string, happyRecs: FixtureRecord[]): { steps: ApplyStep[]; problems: string[]; ledger: { steps: number; source_rows: number; additional_rows: number; documents: number; stock_movements: number } } {
  const problems: string[] = [];
  if (happyRecs.length !== 18) problems.push(`happy: ожидалось 18 строк-проверок (17 шагов + второй узел шага 17), получено ${happyRecs.length}`);
  const stepSet = new Set(happyRecs.map((r) => r.step_id));
  for (const s of happyStepIds()) if (!stepSet.has(s)) problems.push(`happy: отсутствует шаг ${s} — неполный план процесса, применение запрещено`);
  const s17 = happyRecs.filter((r) => r.step_id === 'happy::STEP-017');
  if (s17.length !== 2) problems.push(`happy: шаг 17 (двухузловой M15/K7) — в плане ${s17.length} строк, ожидалось 2 (B20)`);
  const lineRows: InsertRow[] = [];
  for (const line of nodesSqlText.split(/\r?\n/)) { const r = parseInsertLine(line); if (r && r.table === 'line' && r.columns.includes('process_id') && colOf(r, 'process_id') === HAPPY) lineRows.push(r); }
  const lineBySource = new Map<string, InsertRow>();
  for (const r of lineRows) lineBySource.set(colOf(r, 'id'), r);
  const demoNom = happyNomenclature();
  const steps: ApplyStep[] = [
    { order: 100, kind: 'demo-nomenclature', table: 'nomenclature', target_id: demoNom.target_id,
      sql_text: `insert into nomenclature (id, name) values (${lit(demoNom.target_id)}, ${lit(demoNom.name)}) on conflict (id) do nothing;`,
      content_hash: md5canon('nomenclature', ['id','name'], [demoNom.target_id, demoNom.name]), expected_name: demoNom.name },
  ];

  const seenOrder = new Set<string>();
  for (const rec of happyRecs) {
    if (seenOrder.has(rec.target_customer_order_id)) continue;
    seenOrder.add(rec.target_customer_order_id);
    const num = numOf(rec);
    const cols = ['id','number','date','operation','counterparty_id','contract_id','organization_id','total','status'];
    const vals = [rec.target_customer_order_id, `'${num}'`, 'current_date', "'sale'", HAPPY_COUNTERPARTY_ID, HAPPY_CONTRACT_ID, HAPPY_ORG_ID, '0', "'new'"];
    steps.push({ order: 1500 + seenOrder.size * 10, kind: 'customer-order', table: 'customer_order', target_id: rec.target_customer_order_id,
      sql_text: `insert into customer_order (id, number, date, operation, counterparty_id, contract_id, organization_id, total, status) values (${vals.map(lit).join(', ')}) on conflict (id) do nothing;`,
      content_hash: md5canon('customer_order', cols, vals), expected_number: num, expected_status: 'new' });
  }

  for (const rec of happyRecs) {
    const r = lineBySource.get(rec.source_line_id);
    if (!r) { problems.push(`happy: строка ${rec.source_line_id} не найдена в nodes.sql`); continue; }
    const cols = ['id','customer_order_id','operation','status','quantity','nomenclature_id','customer_id','contract_id','order_date','comment','internal_order_number','process_id','process_step'];
    const vals = [rec.target_line_id, rec.target_customer_order_id, colOf(r,'operation'), colOf(r,'status'), colOf(r,'quantity'), demoNom.target_id, HAPPY_CUSTOMER_ID, HAPPY_CONTRACT_ID, colOf(r,'order_date'), colOf(r,'comment'), colOf(r,'internal_order_number'), HAPPY, colOf(r,'process_step')];
    steps.push({ order: 3500 + steps.length, kind: 'line', table: 'line', target_id: rec.target_line_id,
      sql_text: `insert into line (id, customer_order_id, operation, status, quantity, nomenclature_id, customer_id, contract_id, order_date, comment, internal_order_number, process_id, process_step) values (${vals.map(lit).join(', ')}) on conflict (id) do nothing;`,
      content_hash: md5canon('line', cols, vals),
      expected_comment: colOf(r,'comment'), expected_status: colOf(r,'status'), expected_process_id: HAPPY, expected_process_step: Number(colOf(r,'process_step') || '0'), expected_operation: colOf(r,'operation'), expected_quantity: colOf(r,'quantity'), expected_nomenclature_id: demoNom.target_id, expected_customer_order_id: rec.target_customer_order_id });
    const fn = FACT_NAMES[Number(rec.step_id.split('STEP-')[1])] ?? 'Фильтр масляный';
    const fcols = ['id','client_order_number','fact_name','fact_qty','fact_article','fact_unit','vehicle_plate'];
    const fvals = [rec.target_fact_id, `'${numOf(rec)}'`, `'${fn}'`, "'1'", "'FLT-OIL-001'", "'шт'", "'А123ВС777'"];
    steps.push({ order: 5500 + steps.length, kind: 'line-fact', table: 'line_fact', target_id: rec.target_fact_id,
      sql_text: `insert into line_fact (id, client_order_number, fact_name, fact_qty, fact_article, fact_unit, vehicle_plate) values (${fvals.map(lit).join(', ')}) on conflict (id) do nothing;`, content_hash: md5canon('line_fact', fcols, fvals) });
  }

  for (const step of [3, 4, 7, 9, 13, 17]) {
    const fn: Record<number, () => ApplyStep[]> = { 3: () => [offerStep(3)], 4: () => [supplierOrderStep(4)], 7: () => [receiptStep(7)], 9: () => [reserveStep(9)], 13: () => [shipmentStep(13)], 17: () => [writeOffStep(17)] };
    for (const s of fn[step]?.() ?? []) steps.push(s);
  }
  steps.push(financeRefStep(1));
  return { steps, problems, ledger: { steps: 17, source_rows: happyRecs.length, additional_rows: s17.length === 2 ? 1 : 0, documents: 6, stock_movements: 4 } };
}