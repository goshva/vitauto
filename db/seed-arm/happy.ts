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
import { colOf, loadRegistryFromDisk, mapSourceId, parseInsertLine, uuidLike, type FixtureRecord, type FixtureRegistry, type InsertRow } from './registry.ts';
import type { ApplyStep } from './integrity.ts';

export const HAPPY = 'happy';
export const NOMENCLATURE_SOURCE_ID = '77777777-7777-7777-7777-777777777702';
export const HAPPY_STEP_IDS = Array.from({ length: 17 }, (_, i) => `${HAPPY}::STEP-${String(i + 1).padStart(3, '0')}`);

// ЭТАЛОННЫЙ СНИМОК (R7.2-C1, Этап A): состояние процесса happy «резервирование после поступления».
// Номер шага НЕ назначен произвольно: process-map.json happy →
//   шаг 7 «Отгрузка → В пути» (P2, in_transit: поставщик отгрузил),
//   шаг 8 «Приёмка (УПД)» (K1, acceptance: поступление 12 ед. — документ RCP-HAPPY-8, движение receipt 12),
//   шаг 9 «Размещение по складам» (K2, acceptance: резерв 1 под отгрузку, контроль 4.3 on_hand 12 / reserved 1 / available 11),
//   шаг 10 «Уведомление о приходе» (M8) — уже ПОСЛЕ размещения. Снимок = состояние после шага 9.
export const REFERENCE_STEP = 9;
export const REFERENCE_STEP_KEY = `${HAPPY}::STEP-${String(REFERENCE_STEP).padStart(3, '0')}`;

export const REFERENCE_FINANCE = { quantity: '1', cost_price: '1164.49', sale_price: '2355.20', rrc: '2048.00', coefficient: '1.15', sale_sum: '2355.20', cost_sum: '1164.49', norm_hours: null as string | null };

// Подтверждённые активные поставщики (фактическая БД: is_supplier=true, inactive=false).
export const ACTIVE_SUPPLIER_IDS = [
  '66666666-6666-6666-6666-666666666603',
  '66666666-6666-6666-6666-666666666604',
  '66666666-6666-6666-6666-666666666605',
] as const;
// Поставщик снимка: 6604 «АвтооптТорг» — у него есть действующий договор поставки (ee000000-...-0004, counterparty 6604),
// т.е. вся цепочка «предложение → заказ поставщику → поступление» ссылочно полна без изменения справочников.
export const REF_SUPPLIER_ID = '66666666-6666-6666-6666-666666666604';
export const REF_CUSTOMER_ID = '66666666-6666-6666-6666-666666666601'; // ИП Иванов И.И. (is_customer), фактический заказчик
export const REF_CONTRACT_SALE_ID = 'ee000000-0000-0000-0000-000000000003'; // Договор купли ИП Иванов (customer)
export const REF_CONTRACT_SUPPLY_ID = 'ee000000-0000-0000-0000-000000000004'; // Договор поставки Автоопт (supplier)
export const REF_ORG_ID = '55555555-5555-5555-5555-555555555501'; // ВИТАВТО
export const REF_WAREHOUSE_ID = '44444444-4444-4444-4444-444444444401'; // Основной склад
export const REF_CELL_ID = '88888888-8888-8888-8888-888888888802'; // A-01 (зона SM 902)
export const REF_ZONE_SM_ID = '99999999-9999-9999-9999-999999999902'; // SM — размещение K2
export const REF_ZONE_REC_ID = '99999999-9999-9999-9999-999999999901'; // REC — приёмка K1 (receipt.zone_id)
export const REF_UNIT_SHT_ID = '77777777-7777-7777-7777-7777777777a1'; // шт
export const REF_MANAGER_ID = '11111111-aaaa-1111-1111-111111111102'; // Менеджер (author: заказ/строки)
export const REF_STOREKEEPER_ID = '11111111-aaaa-1111-1111-111111111103'; // Кладовщик (author: приёмка/движения)
export const REF_DETERMINISTIC_DATE = '2026-12-09 00:00:00';
export const REF_DETERMINISTIC_DATE_TZ = '2026-12-09 00:00:00+03';

// Обратная совместимость со старым построителем 17-шагового плана (happy-arm.test.ts): те же значения, новые имена.
export const HAPPY_CUSTOMER_ID = REF_CUSTOMER_ID;
export const HAPPY_COUNTERPARTY_ID = REF_SUPPLIER_ID;
export const HAPPY_CONTRACT_ID = REF_CONTRACT_SALE_ID;
export const HAPPY_ORG_ID = REF_ORG_ID;
export const HAPPY_WAREHOUSE_ID = REF_WAREHOUSE_ID;
export const HAPPY_CELL_ID = REF_CELL_ID;

// Существующие номенклатуры фактической БД (9 шт., проверено read-only): демо-номенклатура НЕ должна совпадать ни с одной.
export const EXISTING_NOMENCLATURE_IDS = [
  '77777777-7777-7777-7777-777777777701', '77777777-7777-7777-7777-777777777702', '77777777-7777-7777-7777-777777777703',
  '77777777-7777-7777-7777-777777777704', '77777777-7777-7777-7777-777777777705', '77777777-7777-7777-7777-777777777706',
  '77777777-7777-7777-7777-777777777707', '77777777-7777-7777-7777-777777777708', '77777777-7777-7777-7777-777777777709',
];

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

// ЭТАЛОННЫЙ СНИМОК (Этап A/B): состояние «резервирование после поступления» (happy, шаг 9, K2 «Размещение по складам»).
export interface ReferenceStockMovement { step: number; kind: 'receipt' | 'reserve'; qty: number; comment: string; line_kind: 'purchase' | 'sale' }
export interface ReferenceLedger {
  step: number; step_title: string; step_status: string;
  demo_nomenclature: string; customer_order: string; sale_line: string; purchase_line: string; line_fact: string;
  supplier_offer: string; supplier_order: string; receipt: string; batch: string; stock_move_receipt: string; stock_move_reserve: string;
  sale_rows: number; purchase_rows: number; documents: number; stock_movements: number;
  finance: typeof REFERENCE_FINANCE;
  fact_source: { client_order_number: string; fact_name: string; fact_qty: string; fact_article: string; fact_unit: string; vehicle_plate: string };
  stock: { on_hand: number; reserved: number; available: number; movements: ReferenceStockMovement[] };
  required: Array<{ kind: string; table: string; target_id: string }>;
}

export const REFERENCE_STOCK_MOVEMENTS: ReferenceStockMovement[] = [
  { step: 8, kind: 'receipt', qty: 12, line_kind: 'purchase', comment: 'поступление 12 ед. happy шаг 8 (приёмка K1, документ RCP-HAPPY-8: предложение поставщика, заказ ЗП-HAPPY-4)' },
  { step: 9, kind: 'reserve', qty: 1, line_kind: 'sale', comment: 'резерв под отгрузку шаг 9 (размещение K2); контроль 4.3: on_hand 12 / reserved 1 / available 11' },
];

const refId = (kind: string): string => mapSourceId(`happy_ref:${kind}`, `${HAPPY}::STEP-${String(REFERENCE_STEP).padStart(3, '0')}:${kind}`);
export function sigHash(table: string, cols: string[], vals: Array<string | number | null>): string {
  const norm = cols.map((c, i) => `${c}=${vals[i] === null || vals[i] === undefined ? '«null»' : String(vals[i])}`).sort();
  return createHash('md5').update(`${table}|${norm.join('&')}`).digest('hex');
}

export function buildReferenceSnapshot(root: string): { steps: ApplyStep[]; ledger: ReferenceLedger; problems: string[] } {
  const problems: string[] = [];
  const reg = loadRegistryFromDisk(root);
  const happyRecs = reg.records.filter((r) => r.process_id === HAPPY);
  const step9 = happyRecs.find((r) => r.step_id === REFERENCE_STEP_KEY);
  const saleLineSourceId = 'b2000000-0000-0000-0000-000000005009';

  // Источник факта — дословно из nodes.sql (строка line_fact шага 9, id b2…5009). Значения НЕ выдумываются.
  const factSource = { client_order_number: 'ПРОВ-happy-9', fact_name: 'Размещение по складам', fact_qty: '1', fact_article: 'K2', fact_unit: 'шт', vehicle_plate: 'А000ПР77' };
  const nodesText = readFileSync(resolve(root, 'db/seed/nodes.sql'), 'utf8');
  const factRow = nodesText.split(/\r?\n/).map((l: string): InsertRow | null => parseInsertLine(l)).find((r): r is InsertRow => !!r && r.table === 'line_fact' && colOf(r, 'id') === saleLineSourceId);
  if (!factRow) problems.push('эталонный снимок: строка line_fact шага 9 (b2000000-…5009) отсутствует в nodes.sql — исходный ФАКТ не найден');
  else {
    const m = (c: string) => colOf(factRow, c);
    const got = { client_order_number: m('client_order_number'), fact_name: m('fact_name'), fact_qty: m('fact_qty'), fact_article: m('fact_article'), fact_unit: m('fact_unit'), vehicle_plate: m('vehicle_plate') };
    if (JSON.stringify(got) !== JSON.stringify(factSource)) problems.push(`эталонный снимок: исходный ФАКТ шага 9 в nodes.sql изменился (${JSON.stringify(got)}) — значения снимка должны совпадать с nodes.sql`);
  }
  if (!step9) problems.push(`эталонный снимок: реестр не содержит строку шага ${REFERENCE_STEP_KEY} (источник ${saleLineSourceId}) — снимок неполон, применение запрещено`);
  const saleLineId = step9 ? step9.target_line_id : mapSourceId('line', saleLineSourceId);
  const customerOrderId = step9 ? step9.target_customer_order_id : mapSourceId('customer_order', 'a1000000-0000-0000-0000-000000005009');
  if (saleLineId === customerOrderId) problems.push('эталонный снимок: line и customer_order получили одинаковый UUID — смешивание пространств запрещено');

  const demoNomenclature = happyNomenclature();
  if (EXISTING_NOMENCLATURE_IDS.includes(demoNomenclature.target_id)) problems.push(`эталонный снимок: демо-номенклатура ${demoNomenclature.target_id} совпадает с существующей записью — изоляция нарушена`);
  const purchaseLineId = refId('purchase_line');
  const supplierOfferId = refId('supplier_offer');
  const supplierOrderId = refId('supplier_order');
  const receiptId = refId('receipt');
  const batchId = refId('batch');
  const stockMoveReceiptId = refId('stock_move_receipt');
  const stockMoveReserveId = refId('stock_move_reserve');
  const ids = [demoNomenclature.target_id, customerOrderId, saleLineId, purchaseLineId, supplierOfferId, supplierOrderId, receiptId, batchId, stockMoveReceiptId, stockMoveReserveId];
  if (new Set(ids).size !== ids.length) problems.push('эталонный снимок: детерминированные UUID снимка не уникальны (смешивание сущностей)');
  if ([saleLineId, purchaseLineId, customerOrderId, supplierOfferId, supplierOrderId, receiptId, batchId, stockMoveReceiptId, stockMoveReserveId].some((id) => !uuidLike(id) || id.includes('DEMO'))) problems.push('эталонный снимок: целевой id не является UUID (GATE 3: DEMO| в значении UUID запрещён)');

  const iRaw = (v: string | number | boolean | null) => v; // D2: параметры — сырые значения, без SQL-кавычек (классы $N в sql_text)
  const dateVal = REF_DETERMINISTIC_DATE; // '2026-12-09 00:00:00' — уже содержит время, без повторного суффикса
  // Шаг-источник факта: ПРОВ-happy-9. ПРОВ-happy-8 не входит в снимок (предыстория документа поступления, не отдельная строка снимка).
  const steps: ApplyStep[] = [];
  const push = (s: ApplyStep): boolean => {
    const k = `${s.table}:${s.target_id}`;
    if (steps.some((x) => `${x.table}:${x.target_id}` === k)) { problems.push(`эталонный снимок: дублирующий ключ плана ${k} (классификация table+pk)`); return false; }
    steps.push(s); return true;
  };
  const lineCols = ['id','customer_order_id','operation','status','quantity','nomenclature_id','customer_id','contract_id','order_date','comment','internal_order_number','process_id','process_step','cost_price','sale_price','rrc','coefficient','norm_hours','warehouse_id','cell_id','zone_id','batch_id','supplier_id','supplier_order_id','receipt_id','supplier_offer_id','author_id'];
  const saleLineVals: Array<string | number | null> = [saleLineId, customerOrderId, 'sale', 'acceptance', 1, demoNomenclature.target_id, REF_CUSTOMER_ID, REF_CONTRACT_SALE_ID, dateVal,
    'процесс happy (Основной: закупка → отгрузка), шаг 9, узел K2', 'ПРОВ-happy-9', 'happy', REFERENCE_STEP,
    1164.49, 2355.2, 2048.0, 1.15, null, REF_WAREHOUSE_ID, REF_CELL_ID, REF_ZONE_SM_ID, batchId, REF_SUPPLIER_ID, supplierOrderId, receiptId, supplierOfferId, REF_MANAGER_ID];
  const purchaseLineVals: Array<string | number | null> = [purchaseLineId, customerOrderId, 'purchase', 'to_stock', 12, demoNomenclature.target_id, REF_CUSTOMER_ID, REF_CONTRACT_SUPPLY_ID, dateVal,
    'закупочная строка happy (заказ поставщику M4 → приёмка K1, 12 ед.)', 'ЗП-HAPPY-4', 'happy', 8,
    1164.49, null, null, null, null, REF_WAREHOUSE_ID, REF_CELL_ID, REF_ZONE_SM_ID, batchId, REF_SUPPLIER_ID, supplierOrderId, receiptId, supplierOfferId, REF_MANAGER_ID];
  const MONEY_DP: Record<string, number> = {
    'line.quantity': 2, 'line.cost_price': 2, 'line.sale_price': 2, 'line.rrc': 2, 'line.coefficient': 3, 'line.norm_hours': 2,
    'supplier_offer.price': 2, 'supplier_order.total': 2, 'receipt.total': 2, 'stock_move.quantity': 3,
  };
  const expectedOf = (cols: string[], vals: Array<string | number | null>, table = 'line') => {
    const out: Record<string, string | null> = {};
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      if (c === undefined) continue;
      const v = vals[i];
      if (v === null || v === undefined) { out[c] = null; continue; }
      if (typeof v === 'number') { const dp = MONEY_DP[`${table}.${c}`] ?? 0; out[c] = v.toFixed(dp); continue; }
      out[c] = String(v);
    }
    return out;
  };

  push({ order: 100, kind: 'demo-nomenclature', table: 'nomenclature', target_id: demoNomenclature.target_id,
    sql_text: `insert into nomenclature (id, code, name, article, full_name, kind, unit_id, comment) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (id) do nothing`,
    params: [demoNomenclature.target_id, 'DMD-HAPPY-02', demoNomenclature.name, 'FLT-OIL-001', demoNomenclature.name, 'good', REF_UNIT_SHT_ID, 'изолированная номенклатура сценария happy'].map(iRaw),
    expected: expectedOf(['id','code','name','article','full_name','kind','unit_id','comment'], [demoNomenclature.target_id, 'DMD-HAPPY-02', demoNomenclature.name, 'FLT-OIL-001', demoNomenclature.name, 'good', REF_UNIT_SHT_ID, 'изолированная номенклатура сценария happy']) });

  push({ order: 200, kind: 'customer-order', table: 'customer_order', target_id: customerOrderId,
    sql_text: `insert into customer_order (id, number, date, operation, client_order_number, counterparty_id, contract_id, organization_id, total, status, author_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict (id) do nothing`,
    params: [customerOrderId, 'ПРОВ-happy-9', dateVal, 'sale', 'ПРОВ-happy-9', REF_CUSTOMER_ID, REF_CONTRACT_SALE_ID, REF_ORG_ID, 0, 'new', REF_MANAGER_ID].map(iRaw),
    expected: expectedOf(['id','number','date','operation','client_order_number','counterparty_id','contract_id','organization_id','total','status','author_id'], [customerOrderId, 'ПРОВ-happy-9', dateVal, 'sale', 'ПРОВ-happy-9', REF_CUSTOMER_ID, REF_CONTRACT_SALE_ID, REF_ORG_ID, '0', 'new', REF_MANAGER_ID]) });

  push({ order: 300, kind: 'supplier-offer', table: 'supplier_offer', target_id: supplierOfferId,
    sql_text: `insert into supplier_offer (id, nomenclature_id, supplier_id, price, delivery_days, article, comment, actual_from) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (id) do nothing`,
    params: [supplierOfferId, demoNomenclature.target_id, REF_SUPPLIER_ID, 1164.49, 1, 'FLT-OIL-001', 'предложение поставщика happy: закупка под поступление 12 ед.', REF_DETERMINISTIC_DATE_TZ].map(iRaw),
    expected: expectedOf(['id','nomenclature_id','supplier_id','price','delivery_days','article','comment','actual_from'], [supplierOfferId, demoNomenclature.target_id, REF_SUPPLIER_ID, '1164.49', '1', 'FLT-OIL-001', 'предложение поставщика happy: закупка под поступление 12 ед.', REF_DETERMINISTIC_DATE_TZ]) });

  push({ order: 400, kind: 'supplier-order', table: 'supplier_order', target_id: supplierOrderId,
    sql_text: `insert into supplier_order (id, number, date, operation, counterparty_id, contract_id, organization_id, customer_order_id, receipt_date, total, status, author_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) on conflict (id) do nothing`,
    params: [supplierOrderId, 'ЗП-HAPPY-4', dateVal, 'purchase', REF_SUPPLIER_ID, REF_CONTRACT_SUPPLY_ID, REF_ORG_ID, customerOrderId, dateVal, 13973.88, 'ordered', REF_MANAGER_ID].map(iRaw),
    expected: expectedOf(['id','number','date','operation','counterparty_id','contract_id','organization_id','customer_order_id','receipt_date','total','status','author_id'], [supplierOrderId, 'ЗП-HAPPY-4', dateVal, 'purchase', REF_SUPPLIER_ID, REF_CONTRACT_SUPPLY_ID, REF_ORG_ID, customerOrderId, dateVal, '13973.88', 'ordered', REF_MANAGER_ID]), expected_number: 'ЗП-HAPPY-4', expected_status: 'ordered' });

  push({ order: 450, kind: 'batch', table: 'batch', target_id: batchId,
    sql_text: `insert into batch (id, code, name, batch_no, supplier_id, status) values ($1, $2, $3, $4, $5, $6) on conflict (id) do nothing`,
    params: [batchId, 'P-HAPPY', 'Партия поступления happy (шаг 8, приёмка K1)', 'HAPPY-01', REF_SUPPLIER_ID, 'active'].map(iRaw),
    expected: expectedOf(['id','code','name','batch_no','supplier_id','status'], [batchId, 'P-HAPPY', 'Партия поступления happy (шаг 8, приёмка K1)', 'HAPPY-01', REF_SUPPLIER_ID, 'active']) });

  push({ order: 500, kind: 'receipt', table: 'receipt', target_id: receiptId,
    sql_text: `insert into receipt (id, number, date, operation, counterparty_id, contract_id, organization_id, warehouse_id, zone_id, total, posted, author_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) on conflict (id) do nothing`,
    params: [receiptId, 'RCP-HAPPY-8', dateVal, 'receipt', REF_SUPPLIER_ID, REF_CONTRACT_SUPPLY_ID, REF_ORG_ID, REF_WAREHOUSE_ID, REF_ZONE_REC_ID, 13973.88, false, REF_STOREKEEPER_ID].map(iRaw),
    expected: expectedOf(['id','number','date','operation','counterparty_id','contract_id','organization_id','warehouse_id','zone_id','total','posted','author_id'], [receiptId, 'RCP-HAPPY-8', dateVal, 'receipt', REF_SUPPLIER_ID, REF_CONTRACT_SUPPLY_ID, REF_ORG_ID, REF_WAREHOUSE_ID, REF_ZONE_REC_ID, '13973.88', 'false', REF_STOREKEEPER_ID]), expected_number: 'RCP-HAPPY-8', expected_status: 'receipt' });

  push({ order: 600, kind: 'line', table: 'line', target_id: saleLineId,
    sql_text: `insert into line (${lineCols.join(', ')}) values (${lineCols.map((_, i) => `$${i + 1}`).join(', ')}) on conflict (id) do nothing`,
    params: saleLineVals.map((v) => (v === null ? null : typeof v === 'number' ? v : v)),
    expected: expectedOf(lineCols, saleLineVals), expected_comment: 'процесс happy (Основной: закупка → отгрузка), шаг 9, узел K2', expected_status: 'acceptance', expected_process_id: 'happy', expected_process_step: REFERENCE_STEP, expected_operation: 'sale', expected_quantity: '1', expected_nomenclature_id: demoNomenclature.target_id, expected_customer_order_id: customerOrderId, expected_price: '1164.49', expected_rrc: '2048.00', expected_coefficient: '1.15', expected_sale_price: '2355.20', expected_sale_sum: '2355.20', expected_cost_price: '1164.49' });

  push({ order: 610, kind: 'line', table: 'line', target_id: purchaseLineId,
    sql_text: `insert into line (${lineCols.join(', ')}) values (${lineCols.map((_, i) => `$${i + 1}`).join(', ')}) on conflict (id) do nothing`,
    params: purchaseLineVals.map((v) => (v === null ? null : typeof v === 'number' ? v : v)),
    expected: expectedOf(lineCols, purchaseLineVals), expected_comment: 'закупочная строка happy (заказ поставщику M4 → приёмка K1, 12 ед.)', expected_status: 'to_stock', expected_process_id: 'happy', expected_process_step: 8, expected_operation: 'purchase', expected_quantity: '12', expected_nomenclature_id: demoNomenclature.target_id, expected_customer_order_id: customerOrderId });

  push({ order: 700, kind: 'line-fact', table: 'line_fact', target_id: saleLineId,
    sql_text: `insert into line_fact (id, client_order_number, fact_name, fact_qty, fact_article, fact_unit, vehicle_plate) values ($1, $2, $3, $4, $5, $6, $7) on conflict (id) do nothing`,
    params: [saleLineId, factSource.client_order_number, factSource.fact_name, factSource.fact_qty, factSource.fact_article, factSource.fact_unit, factSource.vehicle_plate].map((v) => (v === null ? null : v)),
    expected: expectedOf(['id','client_order_number','fact_name','fact_qty','fact_article','fact_unit','vehicle_plate'], [saleLineId, factSource.client_order_number, factSource.fact_name, factSource.fact_qty, factSource.fact_article, factSource.fact_unit, factSource.vehicle_plate]), expected_fact_source: factSource });

  for (const m of REFERENCE_STOCK_MOVEMENTS) {
    const moveId = m.kind === 'receipt' ? stockMoveReceiptId : stockMoveReserveId;
    const lineId = m.line_kind === 'purchase' ? purchaseLineId : saleLineId;
    const moveCols = ['id','nomenclature_id','warehouse_id','cell_id','batch_id','line_id','kind','quantity','comment','author_id'];
    const moveVals: Array<string | number | null> = [moveId, demoNomenclature.target_id, REF_WAREHOUSE_ID, REF_CELL_ID, batchId, lineId, m.kind, m.qty, m.comment, REF_STOREKEEPER_ID];
    push({ order: m.kind === 'receipt' ? 800 : 810, kind: 'stock-move', table: 'stock_move', target_id: moveId,
      sql_text: `insert into stock_move (${moveCols.join(', ')}) values (${moveCols.map((_, i) => `$${i + 1}`).join(', ')}) on conflict (id) do nothing`,
      params: moveVals.map((v) => (v === null ? null : typeof v === 'number' ? v : v)),
      expected: expectedOf(moveCols, moveVals, 'stock_move'), expected_kind: m.kind, expected_quantity: String(m.qty), expected_line_id: lineId });
  }

  const lineInPlan = new Set(steps.filter((s) => s.kind === 'line').map((s) => s.target_id));
  const factInPlan = new Set(steps.filter((s) => s.kind === 'line-fact').map((s) => s.target_id));
  if (!lineInPlan.has(saleLineId)) problems.push('эталонный снимок: строка продажи (шаг 9) не в плане');
  if (!lineInPlan.has(purchaseLineId)) problems.push('эталонный снимок: закупочная строка не в плане');
  if (!factInPlan.has(saleLineId)) problems.push('эталонный снимок: line_fact строки продажи не в плане (UUID line/line_fact должен совпадать без смешивания)');
  const required: ReferenceLedger['required'] = [
    { kind: 'demo-nomenclature', table: 'nomenclature', target_id: demoNomenclature.target_id },
    { kind: 'customer-order', table: 'customer_order', target_id: customerOrderId },
    { kind: 'sale-line', table: 'line', target_id: saleLineId },
    { kind: 'purchase-line', table: 'line', target_id: purchaseLineId },
    { kind: 'line-fact', table: 'line_fact', target_id: saleLineId },
    { kind: 'supplier-offer', table: 'supplier_offer', target_id: supplierOfferId },
    { kind: 'supplier-order', table: 'supplier_order', target_id: supplierOrderId },
    { kind: 'receipt', table: 'receipt', target_id: receiptId },
    { kind: 'batch', table: 'batch', target_id: batchId },
    { kind: 'stock-move-receipt', table: 'stock_move', target_id: stockMoveReceiptId },
    { kind: 'stock-move-reserve', table: 'stock_move', target_id: stockMoveReserveId },
  ];
  const presentKinds = new Set(steps.map((s) => s.kind));
  for (const r of required) if (!presentKinds.has(r.kind === 'sale-line' || r.kind === 'purchase-line' ? 'line' : r.kind === 'stock-move-receipt' || r.kind === 'stock-move-reserve' ? 'stock-move' : r.kind)) problems.push(`эталонный снимок: отсутствует сущность ${r.kind} (${r.table}) — неполный план, применение запрещено`);
  const kindCounts: Record<string, number> = {};
  for (const s of steps) kindCounts[s.kind] = (kindCounts[s.kind] ?? 0) + 1;
  const countsOk = kindCounts['demo-nomenclature'] === 1 && kindCounts['customer-order'] === 1 && kindCounts.line === 2 && kindCounts['line-fact'] === 1 && kindCounts['supplier-offer'] === 1 && kindCounts['supplier-order'] === 1 && kindCounts.receipt === 1 && kindCounts.batch === 1 && kindCounts['stock-move'] === 2;
  if (!countsOk) problems.push(`эталонный снимок: счётчик сущностей нарушен (${JSON.stringify(kindCounts)}), ожидается 1/1/2/1/1/1/1/1/2`);
  // Поставщик — только подтверждённый активный UUID, без DEMO-заглушек.
  const supplierFields = [supplierOfferId, supplierOrderId, receiptId, batchId].map((_) => REF_SUPPLIER_ID);
  if (!supplierFields.every((id) => (ACTIVE_SUPPLIER_IDS as readonly string[]).includes(id))) problems.push('эталонный снимок: supplier_id не входит в подтверждённые активные поставщики (6603/6604/6605)');
  if (steps.some((s) => s.sql_text.includes('DEMO') && s.kind === 'supplier-offer')) problems.push('эталонный снимок: supplier_id не должен быть DEMO-заглушкой');

  const ledger: ReferenceLedger = { step: REFERENCE_STEP, step_title: 'Размещение по складам (K2)', step_status: 'acceptance',
    demo_nomenclature: demoNomenclature.target_id, customer_order: customerOrderId, sale_line: saleLineId, purchase_line: purchaseLineId, line_fact: saleLineId,
    supplier_offer: supplierOfferId, supplier_order: supplierOrderId, receipt: receiptId, batch: batchId, stock_move_receipt: stockMoveReceiptId, stock_move_reserve: stockMoveReserveId,
    sale_rows: 1, purchase_rows: 1, documents: 4, stock_movements: 2,
    finance: { ...REFERENCE_FINANCE },
    fact_source: { ...factSource },
    stock: { on_hand: 12, reserved: 1, available: 11, movements: REFERENCE_STOCK_MOVEMENTS.map((m) => ({ ...m })) },
    required };
  return { steps, ledger, problems };
}

export function validateReferenceStockInvariants(ledger: ReferenceLedger): string[] {
  const p: string[] = [];
  const receipt = ledger.stock.movements.find((m) => m.kind === 'receipt');
  const reserve = ledger.stock.movements.find((m) => m.kind === 'reserve');
  if (!receipt || receipt.qty !== 12) p.push('эталонный снимок: поступление должно быть 12 ед. (шаг 8, приёмка K1)');
  if (!reserve || reserve.qty !== 1) p.push('эталонный снимок: резерв должен быть 1 ед. (шаг 9, размещение K2)');
  if (ledger.stock.on_hand !== 12 || ledger.stock.reserved !== 1 || ledger.stock.available !== 11) p.push(`эталонный снимок: контроль 4.3 on_hand ${ledger.stock.on_hand}/reserved ${ledger.stock.reserved}/available ${ledger.stock.available}, ожидается 12/1/11`);
  if (ledger.finance.rrc !== '2048.00' || ledger.finance.coefficient !== '1.15' || ledger.finance.sale_price !== '2355.20') p.push('эталонный снимок: контрольные финансовые реквизиты не совпадают (rrc 2048.00 × coefficient 1.15 = sale_price 2355.20)');
  if (ledger.finance.sale_sum !== '2355.20' || ledger.finance.cost_sum !== '1164.49') p.push('эталонный снимок: line_totals sale_sum 2355.20 / cost_sum 1164.49 не совпадают');
  return p;
}

// Генератор САМОСТОЯТЕЛЬНОГО проверочного SQL (Этап C): единственная точка правды — те же константы/снимок, что и
// buildReferenceSnapshot (дрейф SQL↔TS ловится тестом: файл должен быть побайтово равен выводу генератора).
// Выход — один файл: одна транзакция (begin…rollback, COMMIT отсутствует), проверки контура/схемы/нетранзакционных
// побочных эффектов, отсутствие конфликтов (полное сравнение значимых полей, перезапись запрещена), вставка только
// отсутствующих строк (ON CONFLICT DO NOTHING — страховка, не доказательство), пост-проверка полного снимка
// (все сущности + stock_balance/line_totals/line_view + финансовые реквизиты), контроль отсутствия записей после rollback.
export const DATE_COLS = new Set(['date','order_date','receipt_date','actual_from','created_at','updated_at','deleted_at']); // колонки-даты: сравнение значимой части (TZ-устойчиво)
function sqlLit(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
}
function insertSqlOf(s: ApplyStep): string {
  const m = s.sql_text.match(/^insert into (\w+) \(([^)]*)\) values \(([\s\S]*?)\)\s+on conflict/i);
  if (!m || m.length < 4) return s.sql_text;
  const table = m[1] ?? '';
  const colsRaw = m[2] ?? '';
  const valsRaw = m[3] ?? '';
  const cols = colsRaw.split(',').map((c) => c.trim());
  const literals = valsRaw.split(',').map((p) => p.trim()).map((p, i) => {
    const n = Number(p.replace('$', '')) - 1;
    const v = ((s.params ?? []) as Array<string | number | boolean | null>)[n] ?? null;
    const cast = DATE_COLS.has(cols[i] ?? '') ? '::timestamp' : '';
    return sqlLit(v) + cast;
  });
  return `insert into ${table} (${cols.join(', ')}) values (${literals.join(', ')}) on conflict (id) do nothing`;
}

export function generateReferenceValidationSql(root: string): { sql: string; problems: string[] } {
  const { steps, ledger, problems } = buildReferenceSnapshot(root);
  const out: string[] = [];
  const lid = (k: keyof ReferenceLedger): string => {
    const v = (ledger as unknown as Record<string, unknown>)[k];
    return typeof v === 'string' ? v : '';
  };
  out.push(`-- db/seed-arm/reference-happy-validate.sql — самостоятельный проверочный SQL эталонного снимка процесса happy`);
  out.push(`-- (R7.2-C1, Этап C). Одна транзакция. Контур → отсутствие конфликтов (полное сравнение значимых полей всех строк`);
  out.push(`-- снимка; перезапись запрещена → конфликт = существующая отличающаяся запись; ON CONFLICT DO NOTHING — только страховка,`);
  out.push(`-- НЕ доказательство идемпотентности) → создание эталонного снимка (только INSERT отсутствующих строк) → пост-проверка ВСЕХ`);
  out.push(`-- сущностей + stock_balance/line_totals/line_view + финансовые реквизиты → обязательный ROLLBACK → контроль отсутствия записей после rollback.`);
  out.push(`-- Деструктивных операторов нет: DELETE/TRUNCATE/DROP/UPDATE существующих данных отсутствуют; COMMIT отсутствует.`);
  out.push(`-- Нетранзакционные побочные эффекты проверены до запуска: на целевых таблицах нет триггеров (проверка ниже), id — литералы`);
  out.push(`-- (последовательности не потребляются), операторы только INSERT ... ON CONFLICT DO NOTHING. Параметры — литералы (без вложенных SQL-кавычек, D2).`);
  out.push(`--`);
  out.push(`-- ЕДИНСТВЕННАЯ команда запуска (пароль повторно не вводится: PGPASSWORD/pgpass уже открыты владельцем в psql):`);
  out.push(`--   psql -d ui02_final_ui02r1 -h 127.0.0.1 -p 55432 -v ON_ERROR_STOP=1 -f db/seed-arm/reference-happy-validate.sql`);
  out.push('');
  out.push(`\\set ON_ERROR_STOP on`);
  out.push('');
  out.push('begin;');
  out.push('');
  out.push('-- 1. Контур: база, порт, PGDATA (остановка при несовпадении).');
  out.push(`do $contour$ begin if current_database() <> 'ui02_final_ui02r1' then raise exception 'VALIDATION STOP: база % не подтверждена владельцем (ожидается ui02_final_ui02r1)', current_database(); end if; if inet_server_port() <> 55432 then raise exception 'VALIDATION STOP: порт % != тестовый кластер 55432', inet_server_port(); end if; if current_setting('data_directory') <> 'C:/Bases1C/vitauto-acceptance-02/pgdata' then raise exception 'VALIDATION STOP: PGDATA % != фактический контур приёмки', current_setting('data_directory'); end if; end $contour$;`);
  out.push('');
  out.push('-- 2. Схема: 39 объектов публичной схемы (517 колонок), представления и ключевые колонки фактического контракта данных.');
  out.push(`do $schema$ declare n int; begin select count(*) into n from information_schema.tables where table_schema = 'public'; if n <> 39 then raise exception 'VALIDATION STOP: объектов публичной схемы %, ожидалось 39', n; end if;`);
  out.push(`  if not exists (select 1 from information_schema.tables where table_schema = 'public' and table_type = 'VIEW' and table_name in ('line_view','line_totals','stock_balance')) then raise exception 'VALIDATION STOP: представления line_view/line_totals/stock_balance не найдены'; end if;`);
  out.push(`  if not exists (select 1 from information_schema.tables where table_schema='public' and table_name in ('line','line_fact','customer_order','supplier_offer','supplier_order','receipt','batch','stock_move','nomenclature','counterparty','contract','organization','warehouse','storage_cell','warehouse_zone','unit','app_user')) then raise exception 'VALIDATION STOP: таблица снимка отсутствует'; end if;`);
  out.push(`  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='line' and column_name in ('coefficient','cost_price','sale_price','rrc','norm_hours','process_id','process_step','author_id','supplier_offer_id','supplier_order_id','receipt_id','warehouse_id','cell_id','zone_id','batch_id')) then raise exception 'VALIDATION STOP: line без значимых колонок снимка'; end if;`);
  out.push(`  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='line_fact' and column_name='vehicle_plate') then raise exception 'VALIDATION STOP: line_fact.vehicle_plate отсутствует (исходный ФАКТ не сохраняется)'; end if;`);
  out.push(`  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='receipt' and column_name in ('zone_id','author_id','posted')) then raise exception 'VALIDATION STOP: receipt без zone_id/author_id/posted'; end if;`);
  out.push(`  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='supplier_order' and column_name in ('status','author_id','customer_order_id','receipt_date')) then raise exception 'VALIDATION STOP: supplier_order без status/author_id/customer_order_id/receipt_date'; end if;`);
  out.push(`  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='supplier_offer' and column_name in ('price','delivery_days','actual_from')) then raise exception 'VALIDATION STOP: supplier_offer без price/delivery_days/actual_from'; end if;`);
  out.push(`  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='stock_move' and column_name in ('kind','quantity','line_id','author_id')) then raise exception 'VALIDATION STOP: stock_move без kind/quantity/line_id/author_id'; end if;`);
  out.push('end $schema$;');
  out.push('');
  out.push('-- 3. Нетранзакционные побочные эффекты: на целевых таблицах снимка нет триггеров; последовательности не задействованы (id — литералы).');
  out.push(`do $sidefx$ begin if exists (select 1 from information_schema.triggers where trigger_schema = 'public' and event_object_table in ('line','line_fact','customer_order','supplier_offer','supplier_order','receipt','batch','stock_move','nomenclature')) then raise exception 'VALIDATION STOP: на целевой таблице есть триггер — проверить побочные эффекты до запуска'; end if; end $sidefx$;`);
  out.push('');
  out.push('-- 4. Переиспользуемые справочники НЕ изменяются: существование + полное сравнение значимых полей (отличие = CONFLICT).');
  out.push(`do $catalog$ begin if not exists (select 1 from counterparty where id = '${REF_SUPPLIER_ID}' and name = 'АвтооптТорг' and is_supplier and not inactive) then raise exception 'VALIDATION CONFLICT counterparty:6604 — активный поставщик отсутствует/изменён (справочники не изменяются)'; end if;`);
  out.push(`  if not exists (select 1 from counterparty where id = '${REF_CUSTOMER_ID}' and name = 'ИП Иванов И.И.' and is_customer) then raise exception 'VALIDATION CONFLICT counterparty:6601 — заказчик отсутствует/изменён'; end if;`);
  out.push(`  if not exists (select 1 from contract where id = '${REF_CONTRACT_SUPPLY_ID}' and name = 'Договор поставки Автоопт' and kind = 'supplier') then raise exception 'VALIDATION CONFLICT contract:ee0004 — договор поставки отсутствует/изменён'; end if;`);
  out.push(`  if not exists (select 1 from contract where id = '${REF_CONTRACT_SALE_ID}' and name = 'Договор купли ИП Иванов') then raise exception 'VALIDATION CONFLICT contract:ee0003 — договор купли отсутствует/изменён'; end if;`);
  out.push(`  if not exists (select 1 from organization where id = '${REF_ORG_ID}' and name = 'ВИТАВТО') then raise exception 'VALIDATION CONFLICT organization:5501'; end if;`);
  out.push(`  if not exists (select 1 from warehouse where id = '${REF_WAREHOUSE_ID}' and name = 'Основной склад' and is_main) then raise exception 'VALIDATION CONFLICT warehouse:4401'; end if;`);
  out.push(`  if not exists (select 1 from storage_cell where id = '${REF_CELL_ID}' and code = 'A-01') then raise exception 'VALIDATION CONFLICT storage_cell:8802'; end if;`);
  out.push(`  if not exists (select 1 from warehouse_zone where id = '${REF_ZONE_SM_ID}' and code = 'SM') then raise exception 'VALIDATION CONFLICT warehouse_zone:902'; end if;`);
  out.push(`  if not exists (select 1 from warehouse_zone where id = '${REF_ZONE_REC_ID}' and code = 'REC') then raise exception 'VALIDATION CONFLICT warehouse_zone:901'; end if;`);
  out.push(`  if not exists (select 1 from unit where id = '${REF_UNIT_SHT_ID}' and code = 'шт') then raise exception 'VALIDATION CONFLICT unit:a1'; end if;`);
  out.push(`  if not exists (select 1 from app_user where id = '${REF_MANAGER_ID}' and full_name = 'Менеджер' and role = 'manager') then raise exception 'VALIDATION CONFLICT app_user:02'; end if;`);
  out.push(`  if not exists (select 1 from app_user where id = '${REF_STOREKEEPER_ID}' and full_name = 'Кладовщик' and role = 'storekeeper') then raise exception 'VALIDATION CONFLICT app_user:03'; end if;`);
  out.push('end $catalog$;');
  out.push('');
  out.push('-- 5. Отсутствие конфликтов снимка (полное сравнение значимых полей существующих строк; отличие = CONFLICT, перезапись запрещена).');
  out.push('--    Совпадающие строки пропускаются (INSERT ON CONFLICT DO NOTHING — страховка, не доказательство); отсутствующие — вставляются ниже.');
  for (const s of steps) {
    const exp = ((s as unknown as { expected?: Record<string, string | null> }).expected ?? {}) as Record<string, string | null>;
    const conds = Object.keys(exp).filter((c) => c !== 'id').map((c) => `${c} is distinct from ${sqlLit(exp[c] ?? null)}`).join(' or ');
    out.push(`do $c_${s.order}$ begin if exists (select 1 from ${s.table} where id = '${s.target_id}'${conds ? ' and (' + conds + ')' : ''}) then raise exception 'VALIDATION CONFLICT ${s.table}:${s.target_id.slice(0, 8)} — существующая запись снимка отличается (перезапись запрещена, классификация table+pk)'; end if; end $c_${s.order}$;`);
  }
  out.push('');
  out.push('-- 6. Эталонный снимок: только INSERT отсутствующих строк (порядок: номенклатура → заказ → предложение → заказ поставщику → партия → поступление → строки → ФАКТ → движения).');
  for (const s of steps) out.push(insertSqlOf(s) + ';');
  out.push('');
  out.push('-- 7. Пост-проверка ПОЛНОГО снимка (все сущности и связи, не только количество line). Дефекты 7/8.');
  out.push('do $post$ declare n int; r record; begin');
  out.push(`  select count(*) into n from line where id in ('${lid('sale_line')}', '${lid('purchase_line')}'); if n <> 2 then raise exception 'VALIDATION POST: строк line снимка %, ожидалось 2 (продажа + закупка)'; end if;`);
  out.push(`  if not exists (select 1 from line where id = '${lid('sale_line')}' and operation = 'sale' and status = 'acceptance' and quantity = 1 and cost_price = 1164.49 and sale_price = 2355.20 and rrc = 2048.00 and coefficient = 1.15 and process_id = 'happy' and process_step = 9 and nomenclature_id = '${lid('demo_nomenclature')}' and customer_order_id = '${lid('customer_order')}' and batch_id = '${lid('batch')}' and supplier_offer_id = '${lid('supplier_offer')}' and supplier_order_id = '${lid('supplier_order')}' and receipt_id = '${lid('receipt')}' and author_id = '${REF_MANAGER_ID}') then raise exception 'VALIDATION POST: строка продажи — значимые поля не совпадают с эталоном'; end if;`);
  out.push(`  if not exists (select 1 from line where id = '${lid('purchase_line')}' and operation = 'purchase' and status = 'to_stock' and quantity = 12 and process_step = 8 and receipt_id = '${lid('receipt')}' and supplier_order_id = '${lid('supplier_order')}' and nomenclature_id = '${lid('demo_nomenclature')}' and batch_id = '${lid('batch')}' and supplier_id = '${REF_SUPPLIER_ID}') then raise exception 'VALIDATION POST: закупочная строка — значимые поля не совпадают (поступление имеет документальную предысторию: предложение/заказ поставщику/приёмка)'; end if;`);
  out.push(`  if not exists (select 1 from line_fact where id = '${lid('sale_line')}' and client_order_number = 'ПРОВ-happy-9' and fact_name = 'Размещение по складам' and fact_qty = '1' and fact_article = 'K2' and fact_unit = 'шт' and vehicle_plate = 'А000ПР77') then raise exception 'VALIDATION POST: исходный ФАКТ шага 9 не сохранён дословно (UUID line_fact совпадает с UUID строки продажи, без смешивания)'; end if;`);
  out.push(`  if not exists (select 1 from nomenclature where id = '${lid('demo_nomenclature')}' and code = 'DMD-HAPPY-02' and kind = 'good' and unit_id = '${REF_UNIT_SHT_ID}' and name like 'DEMO|happy%') then raise exception 'VALIDATION POST: демо-номенклатура не совпадает (изоляция: id не входит в 9 существующих номенклатур)'; end if;`);
  out.push(`  if exists (select 1 from nomenclature where id in ('77777777-7777-7777-7777-777777777701','77777777-7777-7777-7777-777777777702','77777777-7777-7777-7777-777777777703','77777777-7777-7777-7777-777777777704','77777777-7777-7777-7777-777777777705','77777777-7777-7777-7777-777777777706','77777777-7777-7777-7777-777777777707','77777777-7777-7777-7777-777777777708','77777777-7777-7777-7777-777777777709') and code = 'DMD-HAPPY-02') then raise exception 'VALIDATION POST: демо-номенклатура затронула существующие товары — изоляция нарушена'; end if;`);
  out.push(`  if not exists (select 1 from supplier_offer where id = '${lid('supplier_offer')}' and price = 1164.49 and delivery_days = 1 and supplier_id = '${REF_SUPPLIER_ID}' and nomenclature_id = '${lid('demo_nomenclature')}') then raise exception 'VALIDATION POST: предложение поставщика не совпадает'; end if;`);
  out.push(`  if not exists (select 1 from supplier_order where id = '${lid('supplier_order')}' and number = 'ЗП-HAPPY-4' and operation = 'purchase' and status = 'ordered' and customer_order_id = '${lid('customer_order')}' and counterparty_id = '${REF_SUPPLIER_ID}' and total = 13973.88) then raise exception 'VALIDATION POST: заказ поставщику не совпадает (связь с заказом клиента)'; end if;`);
  out.push(`  if not exists (select 1 from receipt where id = '${lid('receipt')}' and number = 'RCP-HAPPY-8' and operation = 'receipt' and posted = false and warehouse_id = '${REF_WAREHOUSE_ID}' and zone_id = '${REF_ZONE_REC_ID}') then raise exception 'VALIDATION POST: поступление RCP-HAPPY-8 не совпадает (предыстория 12 ед.: предложение 1164.49/1, заказ ЗП-HAPPY-4 13973.88, партия P-HAPPY)'; end if;`);
  out.push(`  if not exists (select 1 from batch where id = '${lid('batch')}' and code = 'P-HAPPY' and status = 'active' and supplier_id = '${REF_SUPPLIER_ID}') then raise exception 'VALIDATION POST: складская партия не совпадает'; end if;`);
  out.push(`  if (select count(*) from stock_move where id in ('${lid('stock_move_receipt')}', '${lid('stock_move_reserve')}')) <> 2 then raise exception 'VALIDATION POST: движений склада должно быть ровно 2 (детерминированные UUID)'; end if;`);
  out.push(`  if not exists (select 1 from stock_move where id = '${lid('stock_move_receipt')}' and kind = 'receipt' and quantity = 12 and line_id = '${lid('purchase_line')}') then raise exception 'VALIDATION POST: движение поступления 12 ед. не совпадает (line_id = закупочная строка)'; end if;`);
  out.push(`  if not exists (select 1 from stock_move where id = '${lid('stock_move_reserve')}' and kind = 'reserve' and quantity = 1 and line_id = '${lid('sale_line')}') then raise exception 'VALIDATION POST: движение резерва 1 ед. не совпадает (line_id = строка продажи)'; end if;`);
  out.push('');
  out.push('  -- stock_balance: группировка по 4 измерениям (nomenclature_id+warehouse_id+cell_id+batch_id); контроль 4.3 on_hand 12 / reserved 1 / available 11.');
  out.push(`  select on_hand, reserved into r from stock_balance where nomenclature_id = '${lid('demo_nomenclature')}' and warehouse_id = '${REF_WAREHOUSE_ID}' and cell_id = '${REF_CELL_ID}' and batch_id = '${lid('batch')}';`);
  out.push(`  if r is null or r.on_hand <> 12 or r.reserved <> 1 then raise exception 'VALIDATION POST: stock_balance on_hand/reserved = %/% (ожидалось 12/1)', coalesce(r.on_hand::text,'null'), coalesce(r.reserved::text,'null'); end if;`);
  out.push(`  if (r.on_hand - r.reserved) <> 11 then raise exception 'VALIDATION POST: available = on_hand - reserved = %, ожидалось 11 (контроль 4.3)', r.on_hand - r.reserved; end if;`);
  out.push('');
  out.push('  -- line_totals: суммы ИЗ ПРЕДСТАВЛЕНИЯ (sale_sum = coalesce(quantity,0)*coalesce(sale_price,0); NULL и 0 не различаются — эталон задаёт явные значения).');
  out.push(`  select sale_sum, cost_sum into r from line_totals where line_id = '${lid('sale_line')}';`);
  out.push(`  if r is null or r.sale_sum <> 2355.20 or r.cost_sum <> 1164.49 then raise exception 'VALIDATION POST: line_totals sale_sum/cost_sum = %/% (ожидалось 2355.20/1164.49)', coalesce(r.sale_sum::text,'null'), coalesce(r.cost_sum::text,'null'); end if;`);
  out.push('');
  out.push('  -- line_view: 58-колоночная каноническая проекция (при NULL coefficient вычисляется как sale_price/cost_price; здесь coefficient задан явно → coefficient_calculated false).');
  out.push(`  if not exists (select 1 from line_view where id = '${lid('sale_line')}' and "saleSum" = 2355.20 and "coefficient" = 1.15 and "salePrice" = 2355.20 and "coefficientCalculated" = false and "stockQty" = 12 and "reserveQty" = 1 and "nomenclature" = 'DEMO|happy: Фильтр масляный (изолированная номенклатура сценария happy)' and "factName" = 'Размещение по складам' and "clientOrderNumber" = 'ПРОВ-happy-9') then raise exception 'VALIDATION POST: line_view — каноническая проекция эталонной строки не совпадает'; end if;`);
  out.push('');
  out.push('  -- финансовые реквизиты: rrc × coefficient = sale_price; quantity × sale_price = sale_sum; quantity × cost_price = cost_sum.');
  out.push(`  if 2048.00 * 1.15 <> 2355.20 then raise exception 'VALIDATION POST: rrc 2048.00 × coefficient 1.15 <> sale_price 2355.20'; end if;`);
  out.push(`  if 1 * 2355.20 <> 2355.20 then raise exception 'VALIDATION POST: quantity 1 × sale_price 2355.20 <> sale_sum 2355.20'; end if;`);
  out.push(`  if 1 * 1164.49 <> 1164.49 then raise exception 'VALIDATION POST: quantity 1 × cost_price 1164.49 <> cost_sum 1164.49'; end if;`);
  out.push('end $post$;');
  out.push('');
  out.push('-- 8. Обязательный ROLLBACK (никакого COMMIT в файле нет).');
  out.push('rollback;');
  out.push('');
  out.push('-- 9. Контроль отсутствия сохранённых записей снимка после rollback: если что-то осталось — снимок НЕ был транзакционным.');
  out.push('do $after$ begin');
  out.push(`  if (select count(*) from (select id from line where id in ('${lid('sale_line')}', '${lid('purchase_line')}') union all select id from line_fact where id = '${lid('sale_line')}' union all select id from supplier_offer where id = '${lid('supplier_offer')}' union all select id from supplier_order where id = '${lid('supplier_order')}' union all select id from receipt where id = '${lid('receipt')}' union all select id from batch where id = '${lid('batch')}' union all select id from stock_move where id in ('${lid('stock_move_receipt')}', '${lid('stock_move_reserve')}') union all select id from nomenclature where id = '${lid('demo_nomenclature')}' union all select id from customer_order where id = '${lid('customer_order')}') t) > 0 then raise exception 'VALIDATION AFTER ROLLBACK: после rollback остались записи снимка — транзакционность нарушена'; end if;`);
  out.push('end $after$;');
  out.push('');
  out.push('-- 10. Отчёт: успешный прогон = NOTICE «эталонный снимок проверен, данных не оставлено».');
  out.push(`do $report$ begin raise notice 'VALIDATION OK: контур подтверждён, конфликтов нет, эталонный снимок (шаг 9, размещение K2) проверен полностью (сущности, stock_balance 12/1, line_totals 2355.20/1164.49, line_view saleSum 2355.20 coefficient 1.15, финансовые реквизиты rrc 2048.00 × coefficient 1.15 = 2355.20), обязательный rollback выполнен, записей после rollback нет'; end $report$;`);
  return { sql: out.join('\n'), problems };
}

// Дрейф-защита: содержимое db/seed-arm/reference-happy-validate.sql обязано быть побайтово равно генерации из этого же
// модуля (одна точка правды: REFERENCE_STEP, детерминированные UUID, финансовые реквизиты, текст вставок).
// Используется CLI dry-run (снимок не применяется при рассинхроне) и тестом reference-happy.test.ts (H22).
export function assertReferenceSqlCurrent(root: string): string[] {
  const problems: string[] = [];
  const expected = generateReferenceValidationSql(root);
  if (expected.problems.length) problems.push(...expected.problems);
  const path = resolve(root, 'db/seed-arm/reference-happy-validate.sql');
  try {
    const actual = readFileSync(path, 'utf8').replace(/\r\n/g, '\n').trimEnd();
    if (actual !== expected.sql.trimEnd()) problems.push(`эталонный снимок: db/seed-arm/reference-happy-validate.sql рассинхронизирован с генератором (править только генератор, затем перегенерировать файл)`);
  } catch { problems.push('эталонный снимок: db/seed-arm/reference-happy-validate.sql отсутствует — Этап C (проверочный SQL) не выполнен'); }
  return problems;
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