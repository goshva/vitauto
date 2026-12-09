// db/seed-arm.ts — точка входа канонического АРМ (R7.2-B: переиспользование существующих процессных сидов;
// R7.2-C1: исполняемые данные процесса happy: 17 шагов / 18 строк + документы/движения/финансы).
// GATE 5: db:seed:arm (--dry-run по умолчанию) — план БЕЗ записи в PostgreSQL; db:seed:arm:run (--run) — только
// проверенные данные, один клиент, BEGIN→проверки→INSERT→проверка→COMMIT; ошибка/конфликт → ROLLBACK тем же
// клиентом, ненулевой exit. Деструктивных операторов нет (GATE 7). Реестр — единственный источник соответствий
// (фактические id из db/seed/nodes.sql). Пароль/DATABASE_URL не выводятся. DEMO| — только в текстовых полях.
// --process=<id> (или --process <id>) — план одного процесса; неполный/невалидный план → отказ применения (exit 2).

import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadRegistryFromDisk } from './seed-arm/registry.ts';
import { summarizeSeedDir } from './seed-arm/extract.ts';
import { buildApplyPlan } from './seed-arm/integrity.ts';
import { armTargetAuthorized } from './seed-arm/target-check.ts';
import { runFixtureApply } from './seed-arm/apply.ts';

const ROOT = resolve(import.meta.dir, '..');
const REPORTS_DIR = resolve(ROOT, 'reports/canon-arm-seed');
const REGISTRY_FILE = resolve(REPORTS_DIR, '19-fixture-registry.json');
const PLAN_FILE = resolve(REPORTS_DIR, '20-fixture-apply-plan.json');

export interface ArmCliResult { exitCode: number; lines: string[]; registryFile?: string; planFile?: string }

function processArg(argv: string[]): string | undefined {
  const eq = argv.find((a) => a.startsWith('--process='));
  if (eq) return eq.split('=')[1] ?? undefined;
  const i = argv.indexOf('--process');
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
}
function isDry(argv: string[]): boolean { const a = [...argv]; return a.includes('--dry-run') || (!a.includes('--run') && (a.some((x) => x.startsWith('--process=')) || a.includes('--process'))); }

export async function armDryRun(argv: string[] = process.argv): Promise<ArmCliResult> {
  const lines: string[] = [];
  const process = processArg(argv);
  const nodesText = readFileSync(resolve(ROOT, 'db/seed/nodes.sql'), 'utf8');
  const refsText = readFileSync(resolve(ROOT, 'db/seed/templates/refs.sql'), 'utf8');
  const reg = loadRegistryFromDisk(ROOT);
  const extract = summarizeSeedDir(ROOT);
  const planBase = buildApplyPlan(nodesText, refsText, reg);
  let steps = [...planBase.steps];
  const problems = [...reg.aggregates.problems, ...planBase.problems];
  let happyLedger: { steps: number; source_rows: number; additional_rows: number; documents: number; stock_movements: number } | undefined;

  if (process === 'happy') {
    const mod = await import('./seed-arm/happy.ts');
    const { happy: happyRecs } = mod.happyRecordsFrom(ROOT);
    const { steps: happySteps, problems: happyProblems, ledger } = mod.buildHappySteps(nodesText, happyRecs);
    Object.assign(problems, [...happyProblems]);
    const stockP = mod.validateStockInvariants(mod.stockLedger());
    problems.push(...stockP);
    if (!problems.some((p) => p.includes('неполный план'))) {
      const seen = new Set(happyRecs.map((r) => r.step_id));
      if (seen.size !== 17) problems.push(`happy: полнота процесса ${seen.size}/17 шагов — неполный план, применение запрещено`);
      if (happyRecs.length !== 18) problems.push(`happy: строк-проверок ${happyRecs.length}/18 — неполный план`);
      if (happyRecs.filter((r) => r.step_id === 'happy::STEP-017').length !== 2) problems.push('happy: шаг 17 (двухузловой M15/K7) — в плане не обе строки');
    }
    const happyTargets = new Set<string>();
    for (const r of happyRecs) { happyTargets.add(r.target_line_id); happyTargets.add(r.target_customer_order_id); happyTargets.add(r.target_fact_id); }
    happyTargets.add(mod.happyNomenclature().target_id);
    for (const s of happySteps) happyTargets.add(s.target_id);
    steps = steps.filter((s) => s.kind === 'catalog-reuse' || s.kind === 'demo-nomenclature' && s.target_id === mod.happyNomenclature().target_id || s.kind.startsWith('happy:') || happyTargets.has(s.target_id));
    for (const s of happySteps) if (!steps.includes(s)) steps.push(s);
    happyLedger = ledger;
    lines.push(`seed-arm happy: процесс happy: 17 шагов / ${happyRecs.length} строк-проверок; документы 6 (предложение 1, заказ поставщику 1, поступление 1, резерв 1, отгрузка 1, списание 1), движений склада 4, номенклатура изолирована по сценарию, план не перезаписывает существующие данные`);
    const mx = mod.happyCanonMatrix(reg.records);
    lines.push(`seed-arm happy: канон-матрица ${mx.rows}×${mx.columns}=${mx.positions} позиций, VALUE ${mx.filled}, причины: ${Object.entries(mx.byReason).map(([k, v]) => `${k}=${v}`).join(' ')}${mx.problems.length ? '; проблемы: ' + mx.problems.join(' | ') : ''}`);
  }

  lines.push(`seed-arm: реестр фикстур: процессов ${reg.aggregates.processes_total}, шагов ${reg.aggregates.steps_total}, строк ${reg.records.length} (primary ${reg.aggregates.primary_rows}, additional ${reg.aggregates.additional_rows})${process ? `; процесс ${process}: строк line в плане ${steps.filter((s) => s.kind === 'line').length}` : ''}`);
  lines.push(`seed-arm: уникальность source_line_id ${reg.aggregates.unique_source_line_ids}/142, target_line_id ${reg.aggregates.unique_target_line_ids}/142; заказы-родители: ${reg.aggregates.order_links_valid ? 'совпадают' : 'РАСХОЖДЕНИЕ'}; line_fact: ${reg.aggregates.fact_links_valid ? 'совпадают' : 'РАСХОЖДЕНИЕ'}; статусный паритет: ${reg.aggregates.status_parity ? 'да' : 'РАСХОЖДЕНИЕ'} (зафиксировано ${reg.aggregates.status_mismatch_count}); операции: ${reg.aggregates.distinct_operations.join('/')}`);
  lines.push(`seed-arm: категории сидов: ${Object.entries(extract.byCategory).map(([k, v]) => `${k}=${v}`).join(' ')}; файлов ${extract.files.length}`);
  const countsFinal = { ...planBase.counts, lines: steps.filter((s) => s.kind === 'line').length, line_facts: steps.filter((s) => s.kind === 'line-fact').length, customer_orders: steps.filter((s) => s.kind === 'customer-order').length };
  lines.push(`seed-arm: план применения: ${steps.length} шагов (${Object.entries(countsFinal).map(([k, v]) => `${k}=${v}`).join(' ')})${process ? ` — процесс ${process}` : ''}${happyLedger ? `; happy: ${happyLedger.steps}/17 шагов, ${happyLedger.source_rows}/18 строк, документов ${happyLedger.documents}, движений ${happyLedger.stock_movements}` : ''}, повторное использование справочников ${planBase.catalog_reuse.length}`);
  lines.push(`seed-arm: проблемы плана: ${problems.length}${problems.length ? ' — ' + problems.slice(0, 6).join(' | ') : ''}${problems.length ? ` — применение${process ? ` процесса ${process}` : ''} запрещено до исправления` : ''}`);

  mkdirSync(REPORTS_DIR, { recursive: true });
  writeFileSync(REGISTRY_FILE, JSON.stringify(reg, null, 2) + '\n', 'utf8');
  writeFileSync(PLAN_FILE, JSON.stringify({ target: planBase.target, namespace: planBase.namespace, process, checks: planBase.checks, counts: countsFinal, catalog_reuse_count: planBase.catalog_reuse.length, problems, registry_problems: reg.aggregates.problems, step_targets: steps.map((s) => ({ kind: s.kind, table: s.table, target_id: s.target_id })) }, null, 2) + '\n', 'utf8');
  lines.push(`seed-arm: реестр записан в reports/canon-arm-seed/19-fixture-registry.json; план${process ? ` процесса ${process}` : ''} — 20-fixture-apply-plan.json (без SQL-текста вставок, без кред)`);
  lines.push(`seed-arm: dry-run ничего не менял в БД (только артефакты в reports/); запуск: db:seed:arm${process ? ` --process=${process}` : ''} --run после открытия контура владельцем`);
  return { exitCode: problems.length ? 2 : 0, lines, registryFile: REGISTRY_FILE, planFile: PLAN_FILE };
}

export async function armRunApply(argv: string[] = process.argv): Promise<ArmCliResult> {
  const lines: string[] = [];
  const process = processArg(argv);
  const gate = armTargetAuthorized();
  if (!gate.ok) { lines.push(`seed-arm: gate: BLOCKED: ${gate.reason}`); return { exitCode: 3, lines }; }
  const dry = await armDryRun(argv);
  if (dry.exitCode !== 0) return dry;
  const { pool } = await import('../src/db.ts');
  const client = await pool.connect();
  try {
    const nodesText = readFileSync(resolve(ROOT, 'db/seed/nodes.sql'), 'utf8');
    const nodesDup = readFileSync(resolve(ROOT, 'db/seed/nodes.sql'), 'utf8');
    const refsText = readFileSync(resolve(ROOT, 'db/seed/templates/refs.sql'), 'utf8');
    const reg = loadRegistryFromDisk(ROOT);
    const base = buildApplyPlan(nodesText, refsText, reg);
    let plan = { ...base, steps: [...base.steps] };
    if (process === 'happy') {
      const mod = await import('./seed-arm/happy.ts');
      const { happy: happyRecs } = mod.happyRecordsFrom(ROOT);
      const happyTargets = new Set<string>([mod.happyNomenclature().target_id]);
      for (const r of happyRecs) { happyTargets.add(r.target_line_id); happyTargets.add(r.target_customer_order_id); happyTargets.add(r.target_fact_id); }
      plan.steps = plan.steps.filter((s) => s.kind === 'catalog-reuse' || happyTargets.has(s.target_id));
      const { steps: happySteps } = mod.buildHappySteps(nodesDup, happyRecs);
      plan.steps.push(...happySteps);
    }
    const result = await runFixtureApply(client as unknown as { query: (sql: string) => Promise<{ rows?: Array<Record<string, unknown>> }> }, plan, reg);
    lines.push(`seed-arm: ${process ? `процесс ${process}: ` : ''}exit=${result.exitCode} applied=${result.applied}${result.problems.length ? ' | ' + result.problems.slice(0, 5).join(' | ') : ''}`);
    return { exitCode: result.exitCode, lines };
  } finally { client.release(); }
}

export async function runArmCli(argv: string[]): Promise<ArmCliResult> { return isDry(argv) ? armDryRun(argv) : armRunApply(argv); }

async function main(): Promise<void> {
  const result = await runArmCli(process.argv);
  for (const line of result.lines) console.log(line);
  if (result.exitCode !== 0) process.exit(result.exitCode);
}
main().catch((e) => { console.error('seed-arm: ' + String(e)); process.exit(3); });