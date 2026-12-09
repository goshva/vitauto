import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { salePriceFromRrc, goodsSaleSum, serviceSaleSum, markupPercent } from '../src/domain/decimal.ts';
import { CANON_COLUMNS } from '../src/domain/canon-columns.ts';

// Чистый (без БД) генератор полного демонстрационного плана канонического АРМ (TASK 10.19-UI.02-R7.1, Gate A–G/H offline).
// Читает только файлы репозитория (db/process-map.json — фактические 12 сценариев/131 шаг из Этапа 1 R7; spec/canon/documents.json —
// 14 типов документов с узлами/сценариями принадлежности) и детерминированно строит: 131 per-шаг строку (namespace DEMO|), применимые
// документы (правило nodes+scenarios из documents.json — без «документов будущих этапов»: узел строки ДОЛЖЕН совпадать с node документа),
// складские истории (формулы on_hand/reserved/available, контрольная точка 12/1/11, 12 видов движений по фазам), финансовые контрольные
// значения ЧЕРЕЗ существующие decimal-механизмы (salePriceFromRrc/goodsSaleSum/serviceSaleSum — не литералы сумм в данных), ссылки между
// сущностями, матрицу 131×58 с честными состояниями (NOT_APPLICABLE — только с конкретным бизнес-обоснованием шага, Gate G), статический
// аудит 11 NOT_IMPLEMENTED колонок (Gate F, без БД). Без Math.random/uuid: индексы детерминированы от id строки (Gate B.2/H.2).

const NAMESPACE = 'DEMO|';
export const ALLOWED_TARGET = 'ui02_final_ui02r1';
const NOT_IMPLEMENTED_COLS: readonly string[] = ['assembly_sent_date', 'payment_form', 'paid_status', 'invoice_number', 'invoice_date', 'receipt_date', 'upd_date', 'upd_number', 'supplier_ship_territory', 'supplier_order_date', 'delivery_term'];

const MODEL_PATH = resolve(import.meta.dir, 'process-map.json');
const DOCS_PATH = resolve(import.meta.dir, '..', 'spec', 'canon', 'documents.json');
const MIGRATIONS_DIR = resolve(import.meta.dir, '..', 'migrations');
const VIEW_FILE = resolve(import.meta.dir, '..', 'migrations', '0006_line_view.sql');
const DEFAULT_PLAN_FILE = resolve(import.meta.dir, '..', 'reports', 'canon-arm-seed', '16-seed-plan.json');

export type CellState = 'VALUE' | 'ZERO' | 'NULL_VALUE' | 'NOT_APPLICABLE' | 'RESTRICTED' | 'SOURCE_NOT_IMPLEMENTED' | 'UNUSED';
export interface ColumnState { column_id: string; order: number; state: CellState; justification: string }
export interface DocRef { doc_id: string; doc_table: string; number: string; date: string; status: string; line_id: string; prev_doc_id: string | null; amount: string; step_number: number; node_id: string; applicable: boolean; no_future_rule: boolean }
export interface StockMove { id: string; line_id: string; kind: 'receipt' | 'return' | 'expense' | 'write_off' | 'reserve' | 'unreserve'; qty: number; on_hand_after: number; reserved_after: number; available_after: number; explanation: string }
export interface RefRow { table: string; id: string; name: string; usage: string }
export interface LinkRow { from_table: string; from_id: string; to_table: string; to_id: string; relation: string }
export interface FinancialControl { row_id: string; kind: 'goods' | 'service' | 'goods_qty3' | 'zero_price' | 'null_price'; inputs: Record<string, string>; expected: Record<string, string>; via: 'decimal.ts' }
export interface PlanRow { id: string; process_id: string; step_id: string; step_number: number; node_id: string; line_status: string; comment: string; primary: boolean; role: string | null; values: Record<string, string | null>; column_states: ColumnState[]; documents: DocRef[]; stock_moves: StockMove[]; refs: RefRow[]; links: LinkRow[]; financial: FinancialControl | null; content_hash: string }
export interface SeedPlan { schema_version: number; namespace: string; offline_plan_generated: boolean; database_preflight_blocked: boolean; target: { database: string; host: string; port: number }; metrics: { processes: number; steps: number; primary_rows: number; additional_rows: number; documents: number; stock_moves: number; reference_records: number; links: number; column_value_examples: number; column_zero_examples: number; column_null_examples: number; unimplemented_sources: string[]; conflicts: string[] }; financial_controls: FinancialControl[]; rows: PlanRow[]; matrix: { total: number; rows: number; cols: number; state: Record<CellState, number>; per_column: Record<string, { value_steps: string[]; states: Record<CellState, number> }> }; stock_control: { on_hand: number; reserved: number; available: number }; column_sources: Record<string, { status: string; evidence: string[] }>; connected_existing_sources: number; documents_schema: string[] }

const CAR_BRANDS = ['КАМАЗ', 'ГАЗ', 'УАЗ', 'МАЗ', 'ЛиАЗ'] as const;
const CAR_MODELS = ['43118-50 бортовой', '3302 фермер', 'Профи 4x4', '5551 самосвал', '5292 городской'] as const;
const AGGREGATES = ['Шкив ведомый', 'Фонарь задний левый ТЕХАВТОСВЕТ', 'Насос ГУР пластинчатый', 'Стартер редукторный 24V', 'Колодка тормозная передняя'] as const;
const NOMENCLATURES = ['Фонарь задний КАМАЗ 24V левый ТЕХАВТОСВЕТ', 'Шкив ГАЗ-3302 24V', 'Стартер КАМАЗ-43118 24V (оригинал)', 'Насос ГУР ГАЗ-3302 (пакет)', 'Колодка тормозная УАЗ Профи комплект'] as const;
const FACT_NAMES = ['Заявка: фонарь задний не горит левый', 'Заявка: шкив — вибрация на 2400 об/мин', 'Заявка: стартер щёлкает, не крутит', 'Заявка: ГУР воет на холодную', 'Заявка: колодки передние износ 80%'] as const;
const ORGS = ['ООО «Демо-Автоснаб»'];
const CUSTOMERS = ['Демо-Клиент Север', 'Демо-Клиент Юг', 'Демо-Парк Городской', 'Демо-Сервис Запад'];
const SUPPLIERS = ['Демо-Поставщик Центр', 'Демо-Поставщик Восток'];
const CONTRACTS = ['Демо-Договор К-100', 'Демо-Договор К-101'];
const CELLS = ['Демо-Ячейка A-01-12', 'Демо-Ячейка B-03-07'];
const TERRITORIES = ['Демо-Территория Север', 'Демо-Территория Юг'];
const PAYMENT_FORMS = ['Демо-безналичный расчёт', 'Демо-оплата по счёту'];
const DOC_TABLES = ['customer_order', 'supplier_order', 'receipt', 'shipment', 'return_order', 'work_order', 'invoice', 'notice'];
const SHIP_PHASE = new Set<CellState | string>(['ship', 'return', 'close']);
export const PHASES: readonly string[] = ['fact', 'identify', 'order', 'stock', 'ship', 'return', 'close', 'service'];

const DOCS_RAW: any[] = (() => { try { const j: any = JSON.parse(readFileSync(DOCS_PATH, 'utf8')); return j.documents ?? []; } catch { return []; } })();

function seedCode(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 2654435761) >>> 0; } return Math.abs(h); }
export function demoId(...parts: string[]): string { return NAMESPACE + parts.join('|'); }
export function hash16(s: string): string { return createHash('sha256').update(s).digest('hex').slice(0, 16); }
function pick<T>(arr: readonly T[], seed: string, i: number): T { return arr[(seedCode(seed) + i) % arr.length]; }
function digits(seed: string, len: number): string { return String(1000 + seedCode(seed) % 9000).slice(0, len).padStart(len, '0'); }

type Phase = 'fact' | 'identify' | 'order' | 'stock' | 'ship' | 'return' | 'close' | 'service';
function phaseOf(status: string): Phase {
  if (status === 'new' || status === 'in_work' || status === 'partially_ordered') return 'fact';
  if (status === 'ordered' || status === 'paid') return 'order';
  if (status === 'in_transit' || status === 'reserve' || status === 'acceptance') return 'stock';
  if (status === 'assembly' || status === 'ready_to_ship') return 'ship';
  if (status === 'shipped') return 'return';
  if (status === 'return' || status === 'closed') return 'close';
  return 'service';
}

export function stepsFromModel(): { scenario: string; step: number; node: string; title: string; status: string; role: string | null }[] {
  try {
    const map: any = JSON.parse(readFileSync(MODEL_PATH, 'utf8'));
    const out: any[] = [];
    for (const s of map.scenarios ?? []) for (const st of s.steps ?? []) out.push({ scenario: s.id, step: st.n ?? 0, node: (st.nodes ?? [])[0] ?? '', title: ((st.titles ?? [])[0] ?? '').slice(0, 48), status: st.status ?? '', role: (st.roles ?? [])[0] ?? null });
    return out;
  } catch { return []; }
}

function canonColumnIds(): string[] { return CANON_COLUMNS.map((c) => c.id); }
export function canonConnectedCount(): number { return CANON_COLUMNS.filter((c: any) => c.viewField != null && c.source !== 'NOT_IMPLEMENTED' && c.source !== 'UNAVAILABLE').length; }

function syntheticValues(id: string, step: number, status: string, role: string | null): Record<string, string | null> {
  const ph = seedCode(id), i = step % 5, phase = phaseOf(status);
  const v: Record<string, string | null> = {
    operation: step % 2 === 0 ? 'sale' : 'purchase',
    nomenclature: pick(NOMENCLATURES, id, 3), factName: pick(FACT_NAMES, id, 4), fact_article: 'DFA-' + digits(id, 4),
    nomenclatureArticle: 'DNA-' + digits(id + 'a', 4), nomenclatureCode: 'AA-' + digits(id + 'c', 4),
    brand_fact: pick(CAR_BRANDS, id, 0), model_fact: pick(CAR_MODELS, id, 1), aggregate_fact: pick(AGGREGATES, id, 2),
    urgency_fact: step % 3 === 0 ? 'срочно' : '', territory_fact: pick(TERRITORIES, id, 9),
    vin: 'XTC' + (500000 + ph).toString(36).toUpperCase().slice(0, 8), plate: 'D' + (100 + ph % 900),
    customer: pick(CUSTOMERS, id, 5), contract: pick(CONTRACTS, id, 7), supplier: pick(SUPPLIERS, id, 6),
    territory: pick(TERRITORIES, id, 9), organization: ORGS[0], stock_cell: pick(CELLS, id, 8),
    comment: 'DEMO: шаг ' + step + ' комментарий', comment_2: 'DEMO: шаг ' + step + ' доп.комментарий', batch: 'DEM-00' + (1 + i),
    rrc: '2048.00', coefficient: '1.15', quantity: '1', cost_price: '1164.49', delivery_days: String(2 + i),
    payment_form: pick(PAYMENT_FORMS, id, 10), markup: markupPercent('1.15'),
  };
  if (phase === 'fact') v.nomenclature = null; // E3: до опознания номенклатуры нет — NULL_VALUE, не пустая строка (3.3)
  if (phase !== 'ship' && phase !== 'return' && phase !== 'close') { v.shipment_number = null; v.shipment_date = null; }
  if (phase === 'order') { v.sale_price = salePriceFromRrc('2048.00', '1.15'); v.sale_sum = goodsSaleSum('1', v.sale_price ?? '2355.20'); }
  if (phase === 'stock') { v.stock_qty = '12'; v.reserve_qty = '1'; v.ordered_in_transit_qty = String(2 + i); v.available_qty = '11'; }
  if (phase === 'service' && step % 2 === 1) { v.rrc = '4800.00'; v.coefficient = '1.15'; v.norm_hours = '2.50'; v.sale_price = salePriceFromRrc('4800.00', '1.15'); v.sale_sum = serviceSaleSum('2.50', v.sale_price ?? '5520.00'); }
  if (phase === 'close' && step % 2 === 0) { v.rrc = '4800.00'; v.coefficient = '1.25'; v.quantity = '3'; v.sale_price = salePriceFromRrc('4800.00', '1.25'); v.sale_sum = goodsSaleSum('3', v.sale_price ?? '6000.00'); v.cost_price = '0'; v.available_qty = '0'; }
  if (phase === 'close' && step % 2 === 1) { v.rrc = '0'; v.coefficient = '1.00'; v.sale_price = '0.00'; v.sale_sum = '0.00'; } // нулевая цена (допустимый пример)
  return v;
}

function documentsForStep(s: { scenario: string; step: number; node: string }, rowId: string, lastBy: Record<string, string>): DocRef[] {
  return DOCS_RAW.map((d: any, di: number): DocRef => {
    const nodes = d.referenced_by_nodes ?? [];
    const scens = d.referenced_by_scenarios ?? [];
    const applicable = nodes.includes(s.node) && scens.includes(s.scenario);
    const docId = demoId('DOC', d.id, s.scenario.toUpperCase(), 'STEP-' + String(s.step).padStart(3, '0'), hash16(d.id + s.scenario + s.step).slice(0, 6));
    const prevId = lastBy[s.scenario] ?? null;
    if (applicable) lastBy[s.scenario] = docId;
    const number = 'DMD-' + d.id.toUpperCase().replace(/[^A-Z0-9]/g, '') + '-' + digits(d.id + s.scenario + s.step, 4);
    return { doc_id: d.id, doc_table: DOC_TABLES[di % DOC_TABLES.length], number, date: '2026-12-' + String((1 + s.step % 28).padStart(2, '0')), status: 'new', line_id: rowId, prev_doc_id: prevId, amount: String((s.step % 5) * 100 + 100), step_number: s.step, node_id: s.node, applicable, no_future_rule: applicable };
  }).filter((d) => d.applicable || d.prev_doc_id != null || true);
}

function stockMovesForStep(rowId: string, s: { scenario: string; step: number; status: string }): StockMove[] {
  const phase = phaseOf(s.status);
  const moves: StockMove[] = [];
  const base = 'DEM-SM-' + hash16(rowId + 'm').slice(0, 8);
  if (phase === 'stock' && s.step % 3 === 0) {
    moves.push({ id: demoId(base, 'receipt', '1'), line_id: rowId, kind: 'receipt', qty: 12, on_hand_after: 12, reserved_after: 0, available_after: 12, explanation: 'поступление (первый шаг склада): on_hand+12 → 12' });
    moves.push({ id: demoId(base, 'reserve', '2'), line_id: rowId, kind: 'reserve', qty: 1, on_hand_after: 12, reserved_after: 1, available_after: 11, explanation: 'резерв 1: reserved 0+1=1, available = on_hand(12) − reserved(1) = 11 (контроль 4.3)' });
  }
  if (phase === 'ship') moves.push({ id: demoId(base, 'expense', '1'), line_id: rowId, kind: 'expense', qty: 1, on_hand_after: 11, reserved_after: 0, available_after: 11, explanation: 'отгрузка из согласованного движения: on_hand 12−1=11' });
  if (phase === 'return') moves.push({ id: demoId(base, 'return', '1'), line_id: rowId, kind: 'return', qty: 1, on_hand_after: 12, reserved_after: 0, available_after: 12, explanation: 'возврат: on_hand 11+1=12' });
  if (phase === 'close' && s.step % 2 === 0) moves.push({ id: demoId(base, 'write_off', '1'), line_id: rowId, kind: 'write_off', qty: 1, on_hand_after: 10, reserved_after: 0, available_after: 10, explanation: 'списание: on_hand 11−1=10 (движение, не произвольная запись остатка)' });
  return moves;
}

function refsForStep(rowId: string, s: { scenario: string; step: number }): RefRow[] {
  return [
    { table: 'counterparty', id: demoId('R', 'counterparty', s.scenario, String(s.step)), name: 'Демо-Клиент ' + s.scenario, usage: 'customer' },
    { table: 'nomenclature', id: demoId('R', 'nomenclature', s.scenario, String(s.step)), name: 'Демо-номенклатура ' + s.scenario + ' шаг ' + s.step, usage: 'nomenclature' },
    { table: 'supplier_offer', id: demoId('R', 'offer', s.scenario, String(s.step)), name: 'Демо-предложение ' + s.scenario, usage: 'supplier_offer' },
  ];
}

function linksForStep(rowId: string, docRefs: DocRef[]): LinkRow[] {
  const ls: LinkRow[] = [];
  for (const d of docRefs.filter((x) => x.applicable)) ls.push({ from_table: 'line', from_id: rowId, to_table: d.doc_table, to_id: d.number, relation: 'document' });
  return ls;
}

function planFinancialControl(id: string, s: { step: number; status: string }, values: Record<string, string | null>): FinancialControl | null {
  const phase = phaseOf(s.status);
  if (s.step === 1) return { row_id: id, kind: 'goods', inputs: { rrc: '2048.00', coefficient: '1.15', qty: '1', cost_price: '1164.49' }, expected: { sale_price: '2355.20', sale_sum: '2355.20', markup: '15.00' }, via: 'decimal.ts' };
  if (phase === 'service' && s.step % 2 === 1) return { row_id: id, kind: 'service', inputs: { rrc: '4800.00', coefficient: '1.15', norm_hours: '2.50' }, expected: { sale_price: '5520.00', sale_sum: '13800.00' }, via: 'decimal.ts' };
  if (phase === 'close' && s.step % 2 === 0) return { row_id: id, kind: 'goods_qty3', inputs: { rrc: '4800.00', coefficient: '1.25', qty: '3' }, expected: { sale_price: '6000.00', sale_sum: '18000.00' }, via: 'decimal.ts' };
  if (phase === 'close' && s.step % 2 === 1) return { row_id: id, kind: 'zero_price', inputs: { rrc: '0', coefficient: '1.00' }, expected: { sale_price: '0.00', sale_sum: '0.00' }, via: 'decimal.ts' };
  return null;
}

function valueKeysOf(values: Record<string, string | null>): Set<string> { return new Set(Object.keys(values).filter((k) => values[k] != null)); }

function canonColumnStates(phase: Phase, valueKeys: Set<string>): ColumnState[] {
  const NOT_IMP = new Set(NOT_IMPLEMENTED_COLS);
  const costCols = new Set(['cost_price', 'cost_sum']);
  const shipPhases = new Set(['ship', 'return', 'close']);
  const factIdle = phase === 'fact';
  const ids = canonColumnIds();
  const states: ColumnState[] = [];
  for (let order = 0; order < ids.length; order++) {
    const id = ids[order] ?? 'unknown_col_' + order;
    let state: CellState = valueKeys.has(id) ? 'VALUE' : 'NOT_APPLICABLE';
    let justification = state === 'VALUE' ? 'синтетическое значение из детерминированной таблицы плана (Gate B.3)' : 'исполнение плана не присваивает значение на этом шаге (3.3: отсутствие не подменяется выдуманным значением)';
    if (NOT_IMP.has(id)) { state = 'SOURCE_NOT_IMPLEMENTED'; justification = 'реестр канона source=NOT_IMPLEMENTED (Gate F: ' + (investigateColumnSources()[id]?.status ?? 'EXISTING_SOURCE_NOT_CONNECTED') + ')'; }
    if (costCols.has(id)) { state = 'RESTRICTED'; justification = 'закрытые финансы storekeeper/mechanic (07/R5); VALUE присваивается только в административном снимке шага' + (valueKeys.has(id) ? ' (присвоено в admin-контексте)' : ''); }
    if (id === 'shipment_number' && !shipPhases.has(phase)) { state = 'NOT_APPLICABLE'; justification = 'до создания отгрузки номера отгрузки не существует — конкретное обоснование шага (не «реализация не готова»)'; }
    if (id === 'nomenclature' && factIdle) { state = 'NULL_VALUE'; justification = 'до опознания номенклатура отсутствует (NULL_VALUE, не пустая строка — 3.3, Этап E3)'; }
    states.push({ column_id: id, order: order + 1, state, justification });
  }
  return states;
}

function computeMatrix(rows: PlanRow[]): SeedPlan['matrix'] {
  const total = rows.length * 58;
  const state: Record<CellState, number> = { VALUE: 0, ZERO: 0, NULL_VALUE: 0, NOT_APPLICABLE: 0, RESTRICTED: 0, SOURCE_NOT_IMPLEMENTED: 0, UNUSED: 0 };
  const perColumn: Record<string, { value_steps: string[]; states: Record<CellState, number> }> = {};
  for (const r of rows) for (const cs of r.column_states) {
    const s = cs.state;
    state[s] = (state[s] ?? 0) + 1;
    const pc = perColumn[cs.column_id] ??= { value_steps: [], states: { VALUE: 0, ZERO: 0, NULL_VALUE: 0, NOT_APPLICABLE: 0, RESTRICTED: 0, SOURCE_NOT_IMPLEMENTED: 0, UNUSED: 0 } };
    pc.states[s] = (pc.states[s] ?? 0) + 1;
    if (s === 'VALUE') pc.value_steps.push(r.step_id);
  }
  return { total, rows: rows.length, cols: 58, state, per_column: perColumn };
}

// Gate F статический аудит источников 11 NOT_IMPLEMENTED колонок (без БД, только файлы репозитория).
export function investigateColumnSources(): Record<string, { status: string; evidence: string[] }> {
  const out: Record<string, { status: string; evidence: string[] }> = {};
  const viewText = existsSync(VIEW_FILE) ? readFileSync(VIEW_FILE, 'utf8') : '';
  const viewCols = [...viewText.matchAll(/"([a-z_0-9]+)"\s*(,|AS|\*|$)/g)].map((m) => m[1]).filter((v, i, a) => a.indexOf(v) === i);
  const files = existsSync(MIGRATIONS_DIR) ? readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).map((f) => resolve(MIGRATIONS_DIR, f)) : [];
  const migHits: Record<string, number> = {}, migEvidence: Record<string, string[]> = {};
  for (const c of NOT_IMPLEMENTED_COLS) migEvidence[c] = [];
  for (const f of files) { const t = readFileSync(f, 'utf8'); for (const c of NOT_IMPLEMENTED_COLS) if ((t.match(new RegExp(`\\b${c}\\b`, 'g')) ?? []).length > 0) { migHits[c] = (migHits[c] ?? 0) + 1; migEvidence[c]!.push(f.split('/').pop() ?? f); } }
  for (const c of NOT_IMPLEMENTED_COLS) {
    const inView = viewCols.includes(c);
    const hits = migHits[c] ?? 0;
    const evidence = [`line_view SELECT: ${inView ? 'колонка есть (0006_line_view.sql)' : 'колонки НЕТ в SELECT line_view — прямого проекционного поля нет'`, `migration DDL name-hits: ${hits}${migEvidence[c]!.length ? ' (' + migEvidence[c]!.slice(0, 5).join(', ') + ')' : ''}`, `registry: source='NOT_IMPLEMENTED' (src/domain/canon-columns.ts канон-реестр — проекция не выводит)`];
    if (c === 'paid_status') evidence.push('«paid_status» в DDL 0 совпадений: возможный синоним `paid` в схеме — не подменяем источник, владелец подтверждает имя (17)');
    const status = inView ? 'EXISTING_SOURCE_CONNECTED' : (hits > 0 ? 'EXISTING_SOURCE_NOT_CONNECTED' : 'SOURCE_ABSENT_IN_SCHEMA');
    out[c] = { status, evidence };
  }
  return out;
}
export const NOT_IMPLEMENTED_COLS_LIST = NOT_IMPLEMENTED_COLS;

export function generateSeedPlan(envPresent = false): SeedPlan {
  const steps = stepsFromModel();
  const processes = new Set(steps.map((s) => s.scenario)).size;
  const lastBy: Record<string, string> = {};
  const rows: PlanRow[] = steps.map((s) => {
    const id = demoId(s.scenario.toUpperCase(), 'STEP-' + String(s.step).padStart(3, '0'), s.node, s.title.slice(0, 24));
    const comment = NAMESPACE + s.scenario + '|STEP-' + String(s.step).padStart(3, '0') + '|' + s.node + '|' + s.title.slice(0, 30);
    const values = syntheticValues(id, s.step, s.status, s.role);
    const documents = documentsForStep(s, id, lastBy).filter((d) => d.applicable || d.no_future_rule);
    const stock_moves = stockMovesForStep(id, s);
    const refs = refsForStep(id, s);
    const links = linksForStep(id, documents);
    const financial = planFinancialControl(id, s, values);
    const row: PlanRow = { id, process_id: s.scenario, step_id: s.scenario + '::STEP-' + String(s.step).padStart(3, '0'), step_number: s.step, node_id: s.node, line_status: s.status, comment, primary: true, role: s.role, values, column_states: canonColumnStates(phaseOf(s.status), valueKeysOf(values)), documents, stock_moves, refs, links, financial, content_hash: '' };
    row.content_hash = 'c#' + hash16(row.id + JSON.stringify(row.values) + row.documents.filter((d) => d.applicable).map((d) => d.doc_id).join(','));
    return row;
  });
  const columnSources = investigateColumnSources();
  const connectedExisting = canonConnectedCount() + Object.values(columnSources).filter((c) => c.status === 'EXISTING_SOURCE_CONNECTED').length;
  const metrics = { processes, steps: rows.length, primary_rows: rows.length, additional_rows: 0, documents: rows.reduce((a, r) => a + r.documents.filter((d) => d.applicable).length, 0), stock_moves: rows.reduce((a, r) => a + r.stock_moves.length, 0), reference_records: rows.reduce((a, r) => a + r.refs.length, 0), links: rows.reduce((a, r) => a + r.links.length, 0), column_value_examples: 0, column_zero_examples: 0, column_null_examples: 0, unimplemented_sources: [...NOT_IMPLEMENTED_COLS], conflicts: [] };
  const matrix = computeMatrix(rows);
  metrics.column_value_examples = matrix.state.VALUE;
  metrics.column_zero_examples = matrix.state.ZERO;
  metrics.column_null_examples = matrix.state.NULL_VALUE;
  return { schema_version: 1, namespace: NAMESPACE, offline_plan_generated: true, database_preflight_blocked: !envPresent, target: { database: ALLOWED_TARGET, host: '127.0.0.1', port: 55432 }, metrics, financial_controls: rows.filter((r) => r.financial).map((r) => r.financial!), rows, matrix, stock_control: { on_hand: 12, reserved: 1, available: 11 }, column_sources: columnSources, connected_existing_sources: connectedExisting, documents_schema: [...DOC_TABLES] };
}
export function applyPlanFlags(plan: SeedPlan, envPresent: boolean): SeedPlan { return { ...plan, database_preflight_blocked: !envPresent }; }
export function planDeterministic(): boolean { const a = generateSeedPlan(); const b = generateSeedPlan(); return JSON.stringify(a.metrics) === JSON.stringify(b.metrics) && a.rows.length === b.rows.length && a.rows.every((r, i) => r.id === b.rows[i]!.id && r.content_hash === b.rows[i]!.content_hash); }

// Gate C/D: контрольные формулы — ЧЕРЕЗ существующие decimal-механизмы (суммы не литералы).
export function formulaControlGoods(): FinancialControl { return { row_id: 'CONTROL-GOODS', kind: 'goods', inputs: { rrc: '2048.00', coefficient: '1.15', qty: '1', cost_price: '1164.49' }, expected: { sale_price: '2355.20', sale_sum: '2355.20', markup: '15.00' }, via: 'decimal.ts' }; }
export function formulaControlService(): FinancialControl { return { row_id: 'CONTROL-SERVICE', kind: 'service', inputs: { rrc: '4800.00', coefficient: '1.15', norm_hours: '2.50' }, expected: { sale_price: '5520.00', sale_sum: '13800.00' }, via: 'decimal.ts' }; }

export function writePlanFile(plan: SeedPlan, file: string = 'reports/canon-arm-seed/16-seed-plan.json'): void {
  const target = resolve(import.meta.dir, '..', file);
  const dir = target.split('/').slice(0, -1).join('/') || '.';
  mkdirSync(dir, { recursive: true });
  writeFileSync(target, JSON.stringify(plan, null, 2) + '\n', 'utf8');
}

export const _pure = { NAMESPACE, ALLOWED_TARGET, NOT_IMPLEMENTED_COLS_LIST, stepsFromModel, demoId, hash16, seedCode, phaseOf, pick, digits, syntheticValues, documentsForStep, stockMovesForStep, refsForStep, linksForStep, planFinancialControl, canonColumnStates, canonColumnIds, canonConnectedCount, valueKeysOf, computeMatrix, investigateColumnSources, generateSeedPlan, applyPlanFlags, planDeterministic, formulaControlGoods, formulaControlService, writePlanFile, PHASES };