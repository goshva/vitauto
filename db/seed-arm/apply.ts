// Транзакционное применение эталонного снимка (R7.2-C1, Этапы B/C): один выделенный клиент,
// BEGIN → проверки контура/схемы/каталогов → скан содержимого (классификация table+pk, ПОЛНОЕ сравнение значимых
// полей ВСЕХ таблиц снимка, включая line_fact) → INSERT только отсутствующих строк (ON CONFLICT DO NOTHING — только
// страховка; доказательство отсутствия конфликтов — предотбор содержимого + пост-проверка) → полная пост-проверка
// снимка (содержимое всех сущностей + stock_balance/line_totals/line_view + финансовые реквизиты) → COMMIT.
// Ошибка/конфликт/неполный план → ROLLBACK тем же клиентом, ненулевой exit, данные не тронуты.
// Деструктивных операторов нет: TRUNCATE/DROP/DELETE/UPDATE существующих данных отсутствуют.
// D1 пустые списки id → запросы пропускаются (без `IN ()`); D2 параметры — сырые значения $N, без вложенных SQL-кавычек.

import type { ApplyPlan, ApplyStep } from './integrity.ts';
import type { FixtureRegistry } from './registry.ts';
import type { ClientLike, PresenceScan } from './types.ts';
import { checkSchema, checkIdentity, checkCatalogReuse } from './target-check.ts';
import { DATE_COLS } from './happy.ts';

export type { PresenceScan } from './types.ts';
export interface ApplyResult { exitCode: number; applied: boolean; problems: string[] }

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/;

// Текстовое сравнение: null-сентинел совпадает с NULL; даты сравниваются по значимой части (TZ-устойчиво).
function norm(v: unknown): string {
  if (v === null || v === undefined) return '«null»';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  const s = String(v);
  if (DATE_ONLY.test(s)) return s.slice(0, 10);
  if (DATE_TIME.test(s)) return s.slice(0, 19);
  return s;
}

function presentQuery(table: string, expected: Record<string, string | null> | undefined, ids: string[]): string | null {
  if (ids.length === 0) return null; // D1: пустой список — запрос не выполняется
  const cols = expected ? Object.keys(expected).filter((c) => c !== 'id') : [];
  const selects = ['id::text as id', ...cols.map((c) => {
    const sample = expected?.[c] ?? null;
    if (DATE_COLS.has(c)) return `to_char(${c},'YYYY-MM-DD') as ${c}`;
    if (typeof sample === 'string' && DATE_ONLY.test(sample)) return `to_char(${c}::timestamp,'YYYY-MM-DD') as ${c}`;
    if (typeof sample === 'string' && DATE_TIME.test(sample)) return `to_char(${c}::timestamp,'YYYY-MM-DD HH24:MI:SS') as ${c}`;
    return `${c}::text as ${c}`;
  })];
  return `select ${selects.join(', ')} from ${table} where id in (${ids.map((id) => `'${id}'`).join(', ')})`;
}

function rowMatches(row: Record<string, unknown>, expected: Record<string, string | null> | undefined): boolean {
  if (!expected) return true;
  for (const col of Object.keys(expected)) {
    if (col === 'id') continue;
    if (norm(row[col] ?? null) !== norm(expected[col] ?? null)) return false;
  }
  return true;
}

export function presenceScan(): PresenceScan {
  return { linePresent: new Set(), lineSame: new Set(), orderPresent: new Set(), orderSame: new Set(), factPresent: new Set(), factSame: new Set(),
    markPresent: new Set(), nomenclaturePresent: new Set(), nomenclatureSame: new Set(), skipIdentical: new Set(), conflicts: new Set(), conflictPartial: new Set(),
    tablePresent: new Map(), tableSame: new Map() };
}

export async function scanPresence(client: ClientLike, plan: ApplyPlan): Promise<PresenceScan> {
  const scan = presenceScan();
  const byTable = new Map<string, { id: string; expected: Record<string, string | null> | undefined }[]>();
  for (const s of plan.steps) {
    if (s.kind === 'catalog-reuse' || !s.target_id) continue;
    const list = byTable.get(s.table) ?? [];
    list.push({ id: s.target_id, expected: (s as unknown as { expected?: Record<string, string | null> }).expected });
    byTable.set(s.table, list);
  }
  for (const [table, rows] of byTable) {
    const ids = rows.map((r) => r.id);
    const sql = presentQuery(table, rows[0]?.expected, ids);
    let rowsDb: Array<Record<string, unknown>> = [];
    if (sql) rowsDb = (await client.query(sql)).rows ?? [];
    const present = new Set<string>();
    const same = new Set<string>();
    for (const row of rowsDb) {
      const id = String(row.id ?? '');
      present.add(id);
      const exp = rows.find((r) => r.id === id)?.expected;
      if (rowMatches(row, exp)) same.add(id);
      else scan.conflicts.add(`${table}:${id}`);
    }
    scan.tablePresent.set(table, present);
    scan.tableSame.set(table, same);
    // совместимость со старым классификатором строк (B12/B13)
    if (table === 'line') { scan.linePresent = present; scan.lineSame = same; }
    if (table === 'line_fact') { scan.factPresent = present; scan.factSame = same; }
    if (table === 'customer_order') { scan.orderPresent = present; scan.orderSame = same; }
    if (table === 'nomenclature') { scan.nomenclaturePresent = present; scan.nomenclatureSame = same; }
  }
  return scan;
}

export function classifyStep(table: string, pk: string, scan: PresenceScan): 'absent' | 'skip_identical' | 'conflict' | 'conflict_partial' {
  const tablePresent = scan.tablePresent.get(table);
  const tableSame = scan.tableSame.get(table);
  const present = tablePresent?.has(pk) ?? (table === 'line' ? scan.linePresent.has(pk) : table === 'line_fact' ? scan.factPresent.has(pk) : table === 'customer_order' ? scan.orderPresent.has(pk) : table === 'nomenclature' ? scan.nomenclaturePresent.has(pk) : false);
  const same = tableSame?.has(pk) ?? (table === 'line' ? scan.lineSame.has(pk) : table === 'line_fact' ? scan.factSame.has(pk) : table === 'customer_order' ? scan.orderSame.has(pk) : table === 'nomenclature' ? scan.nomenclatureSame.has(pk) : false);
  if (!present) return 'absent';
  if (same) {
    if (table === 'line') {
      const factPresent = scan.factPresent.has(pk) || scan.tablePresent.get('line_fact')?.has(pk) || false;
      const factSame = scan.factSame.has(pk) || scan.tableSame.get('line_fact')?.has(pk) || false;
      if (!factPresent || !factSame) { scan.conflictPartial.add(`line:${pk}`); return 'conflict_partial'; }
    }
    return 'skip_identical';
  }
  scan.conflicts.add(`${table}:${pk}`);
  return 'conflict';
}

// Совместимость: тесты B12/B13 используют старую сигнатуру (target_line_id/target_fact_id).
export function classifyLineStep(rec: { target_line_id: string; target_fact_id: string }, scan: PresenceScan): 'absent' | 'skip_identical' | 'conflict' | 'conflict_partial' {
  return classifyStep('line', rec.target_line_id, scan);
}

export async function verifyReferenceSnapshot(client: ClientLike, ledger: unknown): Promise<string[]> {
  const problems: string[] = [];
  const lg = (ledger as { sale_line?: string; purchase_line?: string; batch?: string; demo_nomenclature?: string; customer_order?: string }) ?? {};
  if (!lg.sale_line) return problems;
  const queryRow = (sql: string): Promise<Record<string, unknown>[]> => client.query(sql).then((r) => r.rows ?? []);
  const sb = await queryRow(`select to_char(on_hand,'FM9999999990.00') as on_hand, to_char(reserved,'FM9999999990.00') as reserved from stock_balance where nomenclature_id='${lg.demo_nomenclature}' and warehouse_id='44444444-4444-4444-4444-444444444401' and cell_id='88888888-8888-8888-8888-888888888802' and batch_id='${lg.batch}'`);
  if (sb.length !== 1 || norm(sb[0]?.on_hand) !== '12' || norm(sb[0]?.reserved) !== '1') problems.push(`пост-проверка: stock_balance ожидался on_hand 12 / reserved 1 (получен ${JSON.stringify(sb)})`);
  else {
    const oh = Number(sb[0]!.on_hand), rs = Number(sb[0]!.reserved);
    if (oh - rs !== 11) problems.push(`пост-проверка: available = on_hand - reserved = ${oh - rs}, ожидалось 11 (контроль 4.3)`);
  }
  const lt = await queryRow(`select to_char(quantity,'FM9999999990.00') as quantity, to_char(sale_sum,'FM9999999990.00') as sale_sum, to_char(cost_sum,'FM9999999990.00') as cost_sum from line_totals where line_id='${lg.sale_line}'`);
  if (lt.length !== 1 || norm(lt[0]?.quantity) !== '1' || norm(lt[0]?.sale_sum) !== '2355.20' || norm(lt[0]?.cost_sum) !== '1164.49') problems.push(`пост-проверка: line_totals продажа ожидались quantity 1 / sale_sum 2355.20 / cost_sum 1164.49 (получено ${JSON.stringify(lt)})`);
  const lv = await queryRow(`select "saleSum","coefficient","salePrice","coefficientCalculated","stockQty","reserveQty","nomenclature","factName","clientOrderNumber" from line_view where id='${lg.sale_line}'`);
  if (lv.length !== 1) problems.push('пост-проверка: строка продажи отсутствует в line_view');
  else {
    const v = lv[0] ?? {};
    if (norm(v.saleSum) !== '2355.20') problems.push(`пост-проверка: line_view.saleSum ${norm(v.saleSum)} != 2355.20`);
    if (norm(v.coefficient) !== '1.15') problems.push(`пост-проверка: line_view.coefficient ${norm(v.coefficient)} != 1.15 (явное значение, не вычисляемое)`);
    if (norm(v.salePrice) !== '2355.20') problems.push(`пост-проверка: line_view.salePrice ${norm(v.salePrice)} != 2355.20`);
    if (norm(v.coefficientCalculated) !== 'false') problems.push(`пост-проверка: line_view.coefficientCalculated должен быть false (коэффициент записан, не вычислен)`);
    if (norm(v.stockQty) !== '12' || norm(v.reserveQty) !== '1') problems.push(`пост-проверка: line_view stockQty/reserveQty ожидались 12/1`);
    if (norm(v.factName) !== 'Размещение по складам') problems.push('пост-проверка: line_view.factName — исходный ФАКТ шага 9 не сохранён');
    if (norm(v.clientOrderNumber) !== 'ПРОВ-happy-9') problems.push('пост-проверка: line_view.clientOrderNumber != ПРОВ-happy-9');
  }
  const counts = await queryRow(`select (select count(*) from line where id in ('${lg.sale_line}','${lg.purchase_line ?? ''}')) as lines, (select count(*) from line_fact where id='${lg.sale_line}') as facts`);
  if (norm(counts[0]?.lines) !== '2') problems.push('пост-проверка: в line должно быть ровно 2 строки снимка (продажа + закупка)');
  if (norm(counts[0]?.facts) !== '1') problems.push('пост-проверка: line_fact ровно одна (id = UUID строки продажи, без смешивания)');
  return problems;
}

// Полная пост-проверка: содержимое ВСЕХ шагов снимка (значимые поля), а не только количество line. Дефекты 7/8.
export async function verifyPlanContent(client: ClientLike, plan: ApplyPlan): Promise<string[]> {
  const problems: string[] = [];
  const byTable = new Map<string, ApplyStep[]>();
  for (const s of plan.steps) { if (s.kind === 'catalog-reuse' || !s.target_id) continue; const list = byTable.get(s.table) ?? []; list.push(s); byTable.set(s.table, list); }
  for (const [table, steps] of byTable) {
    const ids = steps.map((s) => s.target_id).filter(Boolean);
    if (ids.length === 0) continue;
    const sql = presentQuery(table, (steps[0] as unknown as { expected?: Record<string, string | null> }).expected, ids);
    if (!sql) continue;
    const rowsDb = (await client.query(sql)).rows ?? [];
    const byId = new Map(rowsDb.map((r) => [String(r.id ?? ''), r]));
    for (const s of steps) {
      const row = byId.get(s.target_id);
      if (!row) { problems.push(`пост-проверка: ${table}:${s.target_id} не найден после вставки`); continue; }
      const expected = (s as unknown as { expected?: Record<string, string | null> }).expected;
      if (!rowMatches(row, expected)) problems.push(`пост-проверка: содержимое ${table}:${s.target_id} отличается от эталона`);
    }
  }
  return problems;
}

export async function runFixtureApply(client: ClientLike, plan: ApplyPlan, _registry: FixtureRegistry): Promise<ApplyResult> {
  const problems: string[] = [];
  if (!plan.scenario) { problems.push('механизм применения: сценарий не выбран явно (запрещено применять без --process=<готовый сценарий>)'); }
  if (plan.complete !== true) { problems.push('механизм применения: план неполон (complete=false) — применение запрещено'); }
  if (plan.problems && plan.problems.length > 0) problems.push(...plan.problems.map((p) => `план: ${p}`));
  try {
    await client.query('begin');
    problems.push(...await checkIdentity(client));
    problems.push(...await checkSchema(client));
    problems.push(...await checkCatalogReuse(client, plan.catalog_reuse));
    if (problems.length) { await client.query('rollback'); return { exitCode: 2, applied: false, problems }; }
    const scan = await scanPresence(client, plan);
    const classification: Record<string, string> = {};
    for (const s of plan.steps) {
      if (s.kind === 'catalog-reuse' || !s.target_id) continue;
      const cls = classifyStep(s.table, s.target_id, scan);
      classification[`${s.table}:${s.target_id}`] = cls;
      if (cls === 'conflict') problems.push(`конфликт: ${s.table}:${s.target_id} существует и отличается — перезапись запрещена`);
      if (cls === 'conflict_partial') problems.push(`частичный снимок: ${s.table}:${s.target_id} — строка совпадает, line_fact/значимые поля отсутствуют — автоматически не достраиваем`);
    }
    const conflictCount = Object.values(classification).filter((c) => c === 'conflict' || c === 'conflict_partial').length;
    if (conflictCount > 0 || problems.some((p) => /конфликт|частичный/.test(p))) { await client.query('rollback'); return { exitCode: 2, applied: false, problems }; }
    const toInsert = plan.steps.filter((s) => s.kind === 'catalog-reuse' || !s.target_id ? false : classification[`${s.table}:${s.target_id}`] === 'absent');
    try {
      for (const st of toInsert) await client.query(st.sql_text, st.params ?? []);
    } catch (e) { await client.query('rollback').catch(() => {}); return { exitCode: 4, applied: false, problems: [...problems, `ошибка применения: ${String(e)}`] }; }
    const after = await verifyPlanContent(client, plan); // дефекты 7/8: ВСЕ сущности и полное содержимое
    problems.push(...after);
    const ledger = plan.ledger as { sale_line?: string } | undefined;
    if (ledger?.sale_line) problems.push(...await verifyReferenceSnapshot(client, ledger));
    if (problems.length) { await client.query('rollback'); return { exitCode: 4, applied: false, problems }; }
    await client.query('commit');
    return { exitCode: 0, applied: true, problems: [] };
  } catch (e) { await client.query('rollback').catch(() => {}); return { exitCode: 4, applied: false, problems: [...problems, `транзакционная ошибка: ${String(e)}`] }; }
}