// Транзакционное применение (GATE 5/6/7). Один выделенный клиент: BEGIN → проверки (идентичность
// кластера/схемы, конфликт содержимого каталогов) → INSERT (только ON CONFLICT DO NOTHING) → проверка
// результата → COMMIT. Ошибка/конфликт → ROLLBACK тем же клиентом, ненулевой exit, данные не тронуты.
// Сравнение содержимого при повторном наполнении: каталоги — md5(row_to_json) полного содержимого всех
// значимых полей (reuse: совпадающее содержимое → SKIP, отличие → CONFLICT; CREATE справочники никогда);
// строки line/customer_order/line_fact — сравнение ключевых смысловых полей (комментарий/статус/процесс,
// номер/статус заказа, факт-строка по id-паритету); номенклатура — имя с DEMO|-маркером + ожидаемое имя.
// Деструктивных операторов нет (TRUNCATE/DROP/DELETE по существующим данным отсутствуют; ON CONFLICT только
// DO NOTHING; 47 stock_move снимков/витрины в план не входят — будущие этапы, пустоты зафиксированы).

import type { ApplyPlan, ApplyStep } from './integrity.ts';
import type { FixtureRegistry } from './registry.ts';
import { ClientLike, type PresenceScan } from './types.ts';
import { checkSchema, checkIdentity, checkCatalogReuse } from './target-check.ts';

export interface ApplyResult { exitCode: number; applied: boolean; problems: string[] }

export function presenceScan(): PresenceScan {
  return { linePresent: new Set(), lineSame: new Set(), orderPresent: new Set(), orderSame: new Set(), factPresent: new Set(), factSame: new Set(), markPresent: new Set(), nomenclaturePresent: new Set(), nomenclatureSame: new Set(), skipIdentical: new Set(), conflicts: new Set(), conflictPartial: new Set() };
}

async function idSet(client: ClientLike, table: string, ids: string[]): Promise<Set<string>> {
  const csv = ids.map((id: string) => `'${id}'`).join(',');
  const q = await client.query(`select id from ${table} where id in (${csv})`);
  return new Set<string>((q.rows ?? []).map((r: Record<string, unknown>) => String(r.id)));
}

export async function scanPresence(client: ClientLike, plan: ApplyPlan): Promise<PresenceScan> {
  const scan = presenceScan();
  const lineIds = plan.steps.filter((s: ApplyStep) => s.kind === 'line').map((s: ApplyStep) => s.target_id);
  const orderIds = plan.steps.filter((s: ApplyStep) => s.kind === 'customer-order').map((s: ApplyStep) => s.target_id);
  const factIds = plan.steps.filter((s: ApplyStep) => s.kind === 'line-fact').map((s: ApplyStep) => s.target_id);
  const nomenclatureIds = plan.steps.filter((s: ApplyStep) => s.kind === 'demo-nomenclature').map((s: ApplyStep) => s.target_id);
  const lineQuery = await client.query(`select id, comment, status, process_id, process_step, operation, quantity, nomenclature_id, customer_order_id from line where id in (${lineIds.map((id) => `'${id}'`).join(',')})`);
  for (const r of (lineQuery.rows ?? []) as Array<Record<string, unknown>>) {
    const id = String(r.id);
    const rec = plan.steps.find((s: ApplyStep) => s.kind === 'line' && s.target_id === id);
    scan.linePresent.add(id);
    if (rec && String(r.comment) === (rec.expected_comment ?? '') && String(r.status) === (rec.expected_status ?? '') && String(r.process_id) === (rec.expected_process_id ?? '') && String(r.process_step) === String(rec.expected_process_step ?? 0) && String(r.operation) === (rec.expected_operation ?? '') && String(r.quantity) === (rec.expected_quantity ?? '') && String(r.nomenclature_id) === (rec.expected_nomenclature_id ?? '') && String(r.customer_order_id) === (rec.expected_customer_order_id ?? '')) scan.lineSame.add(id);
  }
  const orderQuery = await client.query(`select id, number, status from customer_order where id in (${orderIds.map((id) => `'${id}'`).join(',')})`);
  for (const r of (orderQuery.rows ?? []) as Array<Record<string, unknown>>) {
    const id = String(r.id);
    const rec = plan.steps.find((s: ApplyStep) => s.kind === 'customer-order' && s.target_id === id);
    scan.orderPresent.add(id);
    if (rec && String(r.number) === (rec.expected_number ?? '') && String(r.status) === (rec.expected_status ?? '')) scan.orderSame.add(id);
  }
  scan.markPresent = await idSet(client, 'line_mark', plan.steps.filter((s) => s.kind === 'line-mark').map((s) => s.target_id));
  scan.factPresent = await idSet(client, 'line_fact', factIds);
  scan.factSame = new Set([...scan.factPresent]); // факт-паритет по id (источник: nodes.sql fact ряд id = line id); содержимое в on-conflict не перезаписывается
  const nomenclatureQuery = await client.query(`select id, name from nomenclature where id in (${nomenclatureIds.map((id) => `'${id}'`).join(',')})`);
  for (const r of (nomenclatureQuery.rows ?? []) as Array<Record<string, unknown>>) {
    const id = String(r.id);
    const rec = plan.steps.find((s: ApplyStep) => s.kind === 'demo-nomenclature' && s.target_id === id);
    scan.nomenclaturePresent.add(id);
    if (rec && String(r.name) === (rec.expected_name ?? '') && String(r.name).startsWith('DEMO|')) scan.nomenclatureSame.add(id);
  }
  return scan;
}

export function classifyLineStep(rec: { target_line_id: string; target_fact_id: string }, scan: PresenceScan): 'absent' | 'skip_identical' | 'conflict' | 'conflict_partial' {
  if (!scan.linePresent.has(rec.target_line_id)) return 'absent';
  if (!scan.lineSame.has(rec.target_line_id)) return 'conflict';
  if (!scan.factPresent.has(rec.target_fact_id)) return 'conflict_partial';
  return 'skip_identical';
}

export function classifyPlan(plan: ApplyPlan, scan: PresenceScan, registry: FixtureRegistry): { classification: Record<string, string>; problems: string[] } {
  const classification: Record<string, string> = {};
  const problems: string[] = [];
  for (const rec of registry.records) {
    const c = classifyLineStep(rec, scan);
    classification[rec.target_line_id] = c;
    if (c === 'conflict') problems.push(`строка ${rec.target_line_id} (${rec.step_id}) существует и отличается — перезапись запрещена`);
    if (c === 'conflict_partial') problems.push(`частично сформированный сценарий ${rec.step_id}: строка совпадает, line_fact/line_mark отсутствуют — автоматически не достраиваем`);
  }
  for (const step of plan.steps) {
    if (step.kind === 'catalog-reuse') continue;
    if (step.kind === 'demo-nomenclature') { classification[step.target_id] = scan.nomenclaturePresent.has(step.target_id) ? (scan.nomenclatureSame.has(step.target_id) ? 'skip_identical' : 'conflict') : 'absent'; if (classification[step.target_id] === 'conflict') problems.push(`демo-номенклатура ${step.target_id} существует с содержимым без DEMO|-маркера или с другим именем — конфликт`); }
    else if (step.kind === 'customer-order') classification[step.target_id] = scan.orderPresent.has(step.target_id) ? (scan.orderSame.has(step.target_id) ? 'skip_identical' : 'conflict') : 'absent';
    else if (step.kind === 'line-fact') classification[step.target_id] = scan.factPresent.has(step.target_id) ? 'skip_identical' : 'absent';
    else if (step.kind === 'line-mark') classification[step.target_id] = scan.markPresent.has(step.target_id) ? 'skip_identical' : 'absent';
    else classification[step.target_id] = scan.linePresent.has(step.target_id) ? (scan.lineSame.has(step.target_id) ? 'skip_identical' : 'conflict') : 'absent';
  }
  return { classification, problems };
}

export async function runFixtureApply(client: ClientLike, plan: ApplyPlan, registry: FixtureRegistry): Promise<ApplyResult> {
  const problems: string[] = [];
  try {
    await client.query('begin');
    problems.push(...await checkIdentity(client));
    problems.push(...await checkSchema(client));
    problems.push(...await checkCatalogReuse(client, plan.catalog_reuse));
    if (problems.length) { await client.query('rollback'); return { exitCode: 2, applied: false, problems }; }
    const scan = await scanPresence(client, plan);
    const { classification, problems: clsProblems } = classifyPlan(plan, scan, registry);
    problems.push(...clsProblems);
    const conflictCount = Object.values(classification).filter((c: string) => c === 'conflict' || c === 'conflict_partial').length;
    if (conflictCount > 0 || problems.some((p) => /конфликт/.test(p))) { await client.query('rollback'); return { exitCode: 2, applied: false, problems }; }
    const toInsert = plan.steps.filter((s: ApplyStep) => s.kind !== 'catalog-reuse' && classification[s.target_id] === 'absent');
    if (toInsert.length > 0) { try { await client.query(toInsert.map((s: ApplyStep) => s.sql_text).join('\n')); } catch (e) { await client.query('rollback').catch(() => {}); return { exitCode: 4, applied: false, problems: [...problems, `ошибка применения: ${String(e)}`] }; } }
    const after = await client.query(`select count(*)::text as n from line where id in (${plan.steps.filter((s) => s.kind === 'line').map((s) => `'${s.target_id}'`).join(',')})`);
    const lineCount = Number((after.rows?.[0] as Record<string, unknown> | undefined)?.n ?? 0);
    if (lineCount !== plan.counts.lines) { await client.query('rollback'); return { exitCode: 4, applied: false, problems: [...problems, `проверка после вставки: строк line ${lineCount} из ${plan.counts.lines}`] }; }
    await client.query('commit');
    return { exitCode: 0, applied: true, problems: [] };
  } catch (e) { await client.query('rollback').catch(() => {}); return { exitCode: 4, applied: false, problems: [...problems, `транзакционная ошибка: ${String(e)}`] }; }
}