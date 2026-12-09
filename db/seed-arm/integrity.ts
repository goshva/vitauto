// Статическая целостность плана и его построение (GATE 4/6). Только фактические значения фикстур:
// без эвристик чётности шага, без выбора таблицы документа по индексу, без произвольных остатков,
// без достройки недостающих документов «угадыванием» (их отсутствие фиксируется явно в плане).

import { colOf, parseInsertLine, type FixtureRecord, type FixtureRegistry, type InsertRow } from './registry.ts';
import { buildCatalogExpectedMap, demoNomenclatureFor } from './map-ids.ts';

export interface ApplyStep {
  order: number;
  kind: string;
  table: string;
  target_id: string;
  sql_text: string;
  [extra: string]: unknown; // эталонный снимок: expected/expected_fact_source/expected_kind/expected_line_id (Stage B: полное сравнение значимых полей, классификация table+pk)
  expected_comment?: string;
  expected_status?: string;
  expected_process_id?: string;
  expected_process_step?: number;
  expected_operation?: string;
  expected_quantity?: string;
  expected_name?: string;
  expected_number?: string;
  expected_nomenclature_id?: string;
  expected_price?: string;
  expected_rrc?: string;
  expected_coefficient?: string;
  expected_sale_price?: string;
  expected_sale_sum?: string;
  expected_customer_order_id?: string;
  expected_fact_source?: Record<string, string>;
  params?: Array<string | number | boolean | null>;
  content_hash?: string;
}

export interface ApplyPlan {
  target: { database: string; host: string; port: number };
  namespace: string;
  scenario?: string;          // Stage B.10: явный выбор готового сценария (без него применение запрещено)
  complete?: boolean;         // Stage B.9: неполный план не применяется
  checks: string[];
  catalog_reuse: Array<{ table: string; target_id: string; content_hash: string }>;
  steps: ApplyStep[];
  ledger?: unknown;           // эталонный снимок: счётчики сущностей + контроль 4.3 (для отчёта и пост-проверки)
  counts: Record<string, number>;
  problems: string[];
}

const ALLOWED_TARGET = 'ui02_final_ui02r1';
const REUSE_TABLES = new Set(['counterparty','contract','organization']);
const ORDER_COLS = ['id','number','date','operation','counterparty_id','contract_id','organization_id','total','status'];

function literal(v: string): string {
  if (v === 'null') return 'null';
  if (/^current_date$/i.test(v)) return v;
  if (/^-?\d+(\.\d+)?$/.test(v)) return v;
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v;
  return `'${v.replace(/'/g, "''")}'`;
}
function literals(vals: string[]): string { return vals.map(literal).join(', '); }
function md5canon(table: string, cols: string[], vals: string[]): string { const pairs = cols.map((c, i) => `${c}=${vals[i] ?? ''}`).sort(); return createHash('md5').update(`${table}|${pairs.join('&')}`).digest('hex'); }
import { createHash } from 'node:crypto';

function reparseNodes(nodesSqlText: string): { lineRows: InsertRow[]; orderRows: InsertRow[]; factRows: InsertRow[]; markRows: InsertRow[] } {
  const lineRows: InsertRow[] = [], orderRows: InsertRow[] = [], factRows: InsertRow[] = [], markRows: InsertRow[] = [];
  for (const line of nodesSqlText.split(/\r?\n/)) {
    const r = parseInsertLine(line);
    if (!r) continue;
    if (r.table === 'line' && r.columns.includes('process_id')) lineRows.push(r);
    else if (r.table === 'customer_order' && r.columns.includes('number')) orderRows.push(r);
    else if (r.table === 'line_fact') factRows.push(r);
  }
  return { lineRows, orderRows, factRows, markRows };
}

export function buildApplyPlan(nodesSqlText: string, refsSqlText: string | null, reg: FixtureRegistry): ApplyPlan {
  const problems: string[] = [];
  const checks: string[] = [
    'адресная вставка только по целевым UUID (ON CONFLICT DO NOTHING; содержимое не перезаписывается)',
    'справочники (counterparty/contract/organization) — только повторное использование существующей записи с совпадающим содержимым (отличие = конфликт и остановка)',
    'изолированная демо-номенклатура для номенклатурных FK строк шагов (существующие товары 7777… не затрагиваются; 47 stock_move снимков/витрины в план не входят — будущий этап R7.2-C, явно как отсутствующие данные)',
    'запрещённых операторов в плане нет: TRUNCATE/DROP/DELETE отсутствуют полностью, ON CONFLICT UPDATE-ветка отсутствует (только DO NOTHING + предварительное сравнение содержимого)',
  ];
  const { lineRows, orderRows, factRows, markRows } = reparseNodes(nodesSqlText);
  const orderById = new Map<string, { num: string; date: string; operation: string; cp: string; contractId: string; org: string }>();
  for (const r of orderRows) orderById.set(colOf(r, 'id'), { num: colOf(r, 'number'), date: colOf(r, 'date'), operation: colOf(r, 'operation'), cp: colOf(r, 'counterparty_id'), contractId: colOf(r, 'contract_id'), org: colOf(r, 'organization_id') });
  const factById = new Map<string, InsertRow>();
  for (const r of factRows) factById.set(colOf(r, 'id'), r);
  const markById = new Map<string, InsertRow>();
  for (const r of markRows) markById.set(colOf(r, 'id'), r);
  const lineById = new Map<string, InsertRow>();
  for (const r of lineRows) lineById.set(colOf(r, 'id'), r);
  const byTarget = new Map<string, FixtureRecord>();
  for (const rec of reg.records) byTarget.set(rec.target_line_id, rec);

  const catalogReuse: Array<{ table: string; target_id: string; content_hash: string }> = [];
  if (refsSqlText) {
    const expected = buildCatalogExpectedMap(refsSqlText);
    for (const [key, hash] of expected) { const table = key.split(':')[0] ?? ''; if (REUSE_TABLES.has(table)) catalogReuse.push({ table, target_id: key.slice(table.length + 1), content_hash: hash }); }
  }

  const demoNomenclature = new Map<string, string>();
  const demoSteps: ApplyStep[] = [];
  const distinctNom = new Set<string>();
  for (const r of lineRows) distinctNom.add(colOf(r, 'nomenclature_id'));
  let seq = 1000;
  for (const srcId of [...distinctNom].sort()) {
    const dn = demoNomenclatureFor(srcId, 'номенклатура строки канонического АРМ (изолированная)');
    demoNomenclature.set(srcId, dn.target_id);
    demoSteps.push({ order: seq++, kind: 'demo-nomenclature', table: 'nomenclature', target_id: dn.target_id,
      sql_text: `insert into nomenclature (id, name) values (${literal(dn.target_id)}, ${literal(dn.name)}) on conflict (id) do nothing;` });
  }

  const customerOrders: ApplyStep[] = [];
  const seenOrderTarget = new Set<string>();
  for (const rec of reg.records) {
    if (seenOrderTarget.has(rec.target_customer_order_id)) continue;
    seenOrderTarget.add(rec.target_customer_order_id);
    const o = orderById.get(rec.source_customer_order_id);
    if (!o) { problems.push(`заказ ${rec.source_customer_order_id} строки ${rec.source_line_id} не найден в nodes.sql`); continue; }
    customerOrders.push({ order: 3000 + customerOrders.length, kind: 'customer-order', table: 'customer_order', target_id: rec.target_customer_order_id,
      sql_text: `insert into customer_order (id, number, date, operation, counterparty_id, contract_id, organization_id, total, status) values (${literals([
        rec.target_customer_order_id, o.num, o.date, o.operation, o.cp, o.contractId, o.org, '0', 'new',
      ])}) on conflict (id) do nothing;`,
      content_hash: md5canon('customer_order', ORDER_COLS, [rec.target_customer_order_id, o.num, o.date, o.operation, o.cp, o.contractId, o.org, '0', 'new']),
      expected_number: o.num, expected_status: 'new' });
  }

  const lines: ApplyStep[] = [];
  for (const rec of reg.records) {
    const r = lineById.get(rec.source_line_id);
    if (!r) { problems.push(`строка ${rec.source_line_id} не найдена в nodes.sql`); continue; }
    const nomId = demoNomenclature.get(colOf(r, 'nomenclature_id'));
    if (!nomId) { problems.push(`нет изолированной номенклатуры для ${colOf(r, 'nomenclature_id')}`); continue; }
    lines.push({ order: 4000 + lines.length, kind: 'line', table: 'line', target_id: rec.target_line_id,
      sql_text: `insert into line (id, customer_order_id, operation, status, quantity, nomenclature_id, customer_id, contract_id, order_date, comment, internal_order_number, process_id, process_step) values (${literals([
        rec.target_line_id, rec.target_customer_order_id, colOf(r, 'operation'), colOf(r, 'status'), colOf(r, 'quantity'), nomId, colOf(r, 'customer_id'), colOf(r, 'contract_id'),
        colOf(r, 'order_date'), colOf(r, 'comment'), colOf(r, 'internal_order_number'), colOf(r, 'process_id'), colOf(r, 'process_step'),
      ])}) on conflict (id) do nothing;`,
      expected_comment: colOf(r, 'comment'), expected_status: colOf(r, 'status'), expected_process_id: colOf(r, 'process_id'), expected_process_step: Number(colOf(r, 'process_step') || '0') });
  }

  const facts: ApplyStep[] = [];
  for (const rec of reg.records) {
    const r = factById.get(rec.source_fact_id);
    if (!r) { problems.push(`line_fact ${rec.source_fact_id} строки ${rec.source_line_id} не найден в nodes.sql`); continue; }
    facts.push({ order: 5000 + facts.length, kind: 'line-fact', table: 'line_fact', target_id: rec.target_fact_id,
      sql_text: `insert into line_fact (id, client_order_number, fact_name, fact_qty, fact_article, fact_unit, vehicle_plate) values (${literals([
        rec.target_fact_id, colOf(r, 'client_order_number'), colOf(r, 'fact_name'), colOf(r, 'fact_qty'), colOf(r, 'fact_article'), colOf(r, 'fact_unit'), colOf(r, 'vehicle_plate'),
      ])}) on conflict (id) do nothing;` });
  }

  const marks: ApplyStep[] = [];
  if (markById.size > 0) {
    // line_mark-строки на строку шага есть ТОЛЬКО в процессных снимках (db/seed/processes/*.sql), не в nodes.sql — помечаем как отсутствующие данные
    for (const rec of reg.records) {
      const r = markById.get(rec.source_line_id);
      if (!r) { problems.push(`line_mark ${rec.source_line_id} строки ${rec.source_line_id} не найден в nodes.sql (line_mark отсутствует в посшаговом источнике — данные процессного снимка)`); continue; }
      marks.push({ order: 6000 + marks.length, kind: 'line-mark', table: 'line_mark', target_id: rec.target_line_id,
        sql_text: `insert into line_mark (id, marked, marked_by_id) values (${literals([rec.target_line_id, colOf(r, 'marked'), colOf(r, 'marked_by_id')])}) on conflict (id) do nothing;` });
    }
  }

  const allKeys = [...demoSteps, ...customerOrders, ...lines, ...facts].map((s: ApplyStep) => `${s.kind}:${s.target_id}`);
  const dupKeys = allKeys.filter((k: string, i: number, a: string[]) => a.indexOf(k) !== i);
  if (dupKeys.length) problems.push(`дубликаты kind:target_id в плане: ${[...new Set(dupKeys)].slice(0, 5).join(', ')}`);
  const allTargetIds = [...demoSteps, ...customerOrders, ...lines, ...facts].map((s: ApplyStep) => s.target_id);
  const nonUuid = allTargetIds.filter((id: string) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
  if (nonUuid.length) problems.push(`целевые id не являются UUID (GATE 3): ${nonUuid.slice(0, 5).join(', ')}`);
  const demoInId = allTargetIds.filter((id: string) => /DEMO\|/i.test(id));
  if (demoInId.length) problems.push(`DEMO| запрещён в значении UUID (GATE 3): ${demoInId.slice(0, 5).join(', ')}`);
  for (const rec of reg.records) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rec.target_line_id)) problems.push(`target_line_id не UUID: ${rec.target_line_id}`);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rec.target_customer_order_id)) problems.push(`target_customer_order_id не UUID: ${rec.target_customer_order_id}`);
    if (/DEMO\|/i.test(rec.target_line_id) || /DEMO\|/i.test(rec.target_customer_order_id) || /DEMO\|/i.test(rec.target_fact_id)) problems.push(`DEMO| в целевом UUID строки ${rec.source_line_id}`);
    if (lines.filter((l: ApplyStep) => l.target_id === rec.target_line_id).length !== 1) problems.push(`строка ${rec.source_line_id}: в плане ${lines.filter((l: ApplyStep) => l.target_id === rec.target_line_id).length} строк line для её target — потеря/задвоение второго узла`);
  }

  const distinctSteps = new Set(reg.records.map((r: FixtureRecord) => r.step_id));
  if (distinctSteps.size !== 131 || reg.records.length !== 142) problems.push(`полнота реестра: шагов ${distinctSteps.size}/строк ${reg.records.length} — ожидалось 131/142`);
  if (reg.aggregates.additional_rows !== 11) problems.push(`дополнительных строк двухузловых шагов ${reg.aggregates.additional_rows}, ожидалось 11`);
  if (reg.aggregates.unique_source_line_ids !== 142 || reg.aggregates.unique_target_line_ids !== 142) problems.push(`уникальность source/target нарушена: ${reg.aggregates.unique_source_line_ids}/${reg.aggregates.unique_target_line_ids}`);
  const hashNote = reg.records.every((r: FixtureRecord) => r.source_hash && r.source_hash.length === 64) ? 'sha256 каждой записи задан' : 'отсутствует source_hash';

  return { target: { database: ALLOWED_TARGET, host: '127.0.0.1', port: 55432 }, namespace: 'DEMO|',
    checks: [...checks, `полнота: процессов ${reg.aggregates.processes_total}/${distinctSteps.size} шагов/${reg.records.length} строк/${reg.aggregates.additional_rows} доп.; родительские заказы: ${reg.aggregates.order_links_valid ? 'совпадают' : 'РАСХОЖДЕНИЕ'}; line_fact: ${reg.aggregates.fact_links_valid ? 'совпадают' : 'РАСХОЖДЕНИЕ'}; статусы: ${reg.aggregates.status_parity ? 'паритет с моделью' : 'РАСХОЖДЕНИЕ'}; операции: ${reg.aggregates.operation_parity ? 'все sale' : 'ЕСТЬ РАСХОЖДЕНИЯ'} (${hashNote})`],
    catalog_reuse: catalogReuse, steps: [...demoSteps, ...customerOrders, ...lines, ...facts, ...marks],
    counts: { catalog_reuse: catalogReuse.length, demo_nomenclature: demoSteps.length, customer_orders: customerOrders.length, lines: lines.length, line_facts: facts.length, line_marks: marks.length }, problems };
}