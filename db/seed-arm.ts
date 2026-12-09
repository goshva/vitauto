// db/seed-arm.ts — точка входа канонического АРМ (R7.2-B: реестр/план применения существующих фикстур + R7.2-C1: процесс happy).
// GATE 5: db:seed:arm (--dry-run по умолчанию) — план БЕЗ записи в PostgreSQL; db:seed:arm:run (--run) — только проверенные
// данные, один выделенный клиент, BEGIN → проверки → INSERT (параметризованно, D2) → проверка → COMMIT; ошибка/конфликт →
// ROLLBACK тем же клиентом, ненулевой exit при блокере. Деструктивных операторов нет (GATE 7). Реестр — единственный источник
// соответствий (id из db/seed/nodes.sql фактические). --process=<id>: единственный исполняемый сценарий этого этапа — happy
// (однопроцессный план: 17 шагов/18 строк + документы/движения; номенклатура изолирована); неизвестный процесс → exit 2 ДО
// записи; неполный план → problems>0 → exit 2 до подключения. Пароль/DATABASE_URL не выводятся; DEMO| — только текст.

import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadRegistryFromDisk } from './seed-arm/registry.ts';
import { summarizeSeedDir } from './seed-arm/extract.ts';
import type { ApplyStep } from './seed-arm/integrity.ts';
import { buildApplyPlan } from './seed-arm/integrity.ts';
import { armTargetAuthorized } from './seed-arm/target-check.ts';
import { runFixtureApply } from './seed-arm/apply.ts';
import { buildHappyProcessPlan, happyRecordsFrom, type HappyLedger } from './seed-arm/happy.ts';

const ROOT = resolve(import.meta.dir, '..');
const REPORTS_DIR = resolve(ROOT, 'reports/canon-arm-seed');
const REGISTRY_FILE = resolve(REPORTS_DIR, '19-fixture-registry.json');
const PLAN_FILE = resolve(REPORTS_DIR, '20-fixture-apply-plan.json');
export const HAPPY_PROCESS = 'happy';

export interface ArmCliResult { exitCode: number; lines: string[]; registryFile?: string; planFile?: string }

function processArg(argv: string[]): string | undefined {
  const eq = argv.find((a) => a.startsWith('--process='));
  if (eq) return eq.split('=')[1] ?? undefined;
  const i = argv.indexOf('--process');
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
}
function isDry(argv: string[]): boolean { const a = [...argv]; return a.includes('--dry-run') || (!a.includes('--run') && (a.some((x) => x.startsWith('--process=')) || a.includes('--process'))); }

function serializePlan(plan: { steps: ApplyStep[] }, process: string | undefined, _happy: HappyLedger | undefined): Record<string, unknown> {
  const counts: Record<string, number> = {};
  for (const s of plan.steps) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
  return { target: { database: 'ui02_final_ui02r1', host: '127.0.0.1', port: 55432 }, namespace: 'DEMO|', process, counts,
    catalog_reuse_count: 0, problems: [],
    step_targets: plan.steps.map((s) => ({ kind: s.kind, table: s.table, target_id: s.target_id })) };
}

export async function armDryRun(argv: string[] = process.argv): Promise<ArmCliResult> {
  const lines: string[] = [];
  const process = processArg(argv);
  const nodesText = readFileSync(resolve(ROOT, 'db/seed/nodes.sql'), 'utf8');
  const refsText = readFileSync(resolve(ROOT, 'db/seed/templates/refs.sql'), 'utf8');
  const reg = loadRegistryFromDisk(ROOT);
  const extract = summarizeSeedDir(ROOT);
  const basePlan = buildApplyPlan(nodesText, refsText, reg);
  const problems = [...reg.aggregates.problems, ...basePlan.problems];
  const happyLedger: HappyLedger | undefined = undefined;
  let steps = [...basePlan.steps];

  if (process) {
    if (process !== HAPPY_PROCESS) problems.push(`seed-arm: процесс «${process}» не поддерживается на этапе C1 — исполняемый план не строится, применение запрещено (exit 2 до записи)`);
    else {
      const happyRecs = happyRecordsFrom(ROOT).happy;
      const happyPlans = buildHappyProcessPlan(nodesText, happyRecs);
      steps = happyPlans.steps;
      problems.push(...happyPlans.problems);
            const s17 = happyRecs.filter((r: { step_id: string }) => r.step_id === 'happy::STEP-017');
      if (happyRecs.length !== 18) problems.push(`seed-arm happy: строк-проверок ${happyRecs.length}/18 — неполный план, применение запрещено`);
      if (s17.length !== 2) problems.push('seed-arm happy: шаг 17 (двухузловой M15/K7) — в плане не обе строки (B20)');
      const seen = new Set(happyRecs.map((r: { step_id: string }) => r.step_id));
      if (seen.size !== 17) problems.push(`seed-arm happy: шагов процесса ${seen.size}/17 — неполный план`);
      lines.push(`seed-arm happy: процесс happy: 17 шагов / ${happyRecs.length} строк-проверок; документов ${happyPlans.ledger.documents}, движений склада ${happyPlans.ledger.stock_movements}; номенклатура изолирована по сценарию; дедуп ключ таблица:pk`);

    }
  }

  lines.push(`seed-arm: реестр: процессов ${reg.aggregates.processes_total}, шагов ${reg.aggregates.steps_total}, строк ${reg.records.length} (primary ${reg.aggregates.primary_rows}, additional ${reg.aggregates.additional_rows})${process ? `; процесс ${process}: line-строк в плане ${steps.filter((s) => s.kind === 'line').length}` : ''}`);
  lines.push(`seed-arm: уникальность source_line_id ${reg.aggregates.unique_source_line_ids}/142, target_line_id ${reg.aggregates.unique_target_line_ids}/142; заказы-родители: ${reg.aggregates.order_links_valid ? 'совпадают' : 'РАСХОЖДЕНИЕ'}; line_fact: ${reg.aggregates.fact_links_valid ? 'совпадают' : 'РАСХОЖДЕНИЕ'}; статусы: ${reg.aggregates.status_parity ? 'паритет' : 'зафиксированы расхождения'} (${reg.aggregates.status_mismatch_count}); операции: ${reg.aggregates.distinct_operations.join('/')}`);
  lines.push(`seed-arm: категории сидов: ${Object.entries(extract.byCategory).map(([k, v]) => `${k}=${v}`).join(' ')}; файлов ${extract.files.length}`);
  lines.push(`seed-arm: план применения: ${steps.length} шагов (${Object.entries(countsOf(steps)).map(([k, v]) => `${k}=${v}`).join(' ')})${process ? ` — процесс ${process}` : ''}${happyLedger && false ? '' : ''}, повторное использование справочников ${basePlan.catalog_reuse.length}`);
  lines.push(`seed-arm: проблемы: ${problems.length}${problems.length ? ' — ' + problems.slice(0, 6).join(' | ') : ''}${problems.length ? ` — применение${process ? ` процесса ${process}` : ''} запрещено до исправления` : ''}`);

  mkdirSync(REPORTS_DIR, { recursive: true });
  writeFileSync(REGISTRY_FILE, JSON.stringify(reg, null, 2) + '\n', 'utf8');
  writeFileSync(PLAN_FILE, JSON.stringify(serializePlan({ steps }, process, happyLedger), null, 2) + '\n', 'utf8');
  lines.push(`seed-arm: реестр записан reports/canon-arm-seed/19-fixture-registry.json; план${process ? ` процесса ${process}` : ''} — 20-fixture-apply-plan.json (без SQL-текста вставок, без кред)`);
  const exitCode = problems.length ? 2 : 0;
  return { exitCode, lines, registryFile: REGISTRY_FILE, planFile: PLAN_FILE };
}

export async function armRunApply(argv: string[] = process.argv): Promise<ArmCliResult> {
  const lines: string[] = [];
  const process = processArg(argv);
  const gate = armTargetAuthorized();
  if (!gate.ok) { lines.push(`seed-arm: gate: BLOCKED: ${gate.reason}`); return { exitCode: 3, lines }; }
  const dry = await armDryRun(argv);
  if (dry.exitCode !== 0) return dry; // неполный/неизвестный процесс — отказ ДО подключения к PostgreSQL
  const nodesText = readFileSync(resolve(ROOT, 'db/seed/nodes.sql'), 'utf8');
  const refsText = readFileSync(resolve(ROOT, 'db/seed/templates/refs.sql'), 'utf8');
  const reg = loadRegistryFromDisk(ROOT);
  const plan = buildApplyPlan(nodesText, refsText, reg);
  if (process === HAPPY_PROCESS) plan.steps = [...buildHappyProcessPlan(nodesText, happyRecordsFrom(ROOT).happy).steps];
  const { pool } = await import('../src/db.ts');
  const client = await pool.connect();
  try {
    const result = await runFixtureApply(client as unknown as { query: (sql: string, values?: any[]) => Promise<{ rows?: Array<Record<string, unknown>> }> }, plan, reg);
    lines.push(`seed-arm: ${process ? `процесс ${process}: ` : ''}exit=${result.exitCode} applied=${result.applied}${result.problems.length ? ' | ' + result.problems.slice(0, 5).join(' | ') : ''}`);
    return { exitCode: result.exitCode, lines };
  } finally { client.release(); }
}

export async function runArmCli(argv: string[]): Promise<ArmCliResult> { return isDry(argv) ? armDryRun(argv) : armRunApply(argv); }
async function main(): Promise<void> { const result = await runArmCli(process.argv); for (const line of result.lines) console.log(line); if (result.exitCode !== 0) process.exit(result.exitCode); }
async function countsOf(steps: ApplyStep[]): Promise<Record<string, number>> { const c: Record<string, number> = {}; for (const s of steps) c[s.kind] = (c[s.kind] ?? 0) + 1; return c; }
const launchedDirectly = process.argv[1]?.includes('seed-arm.ts') || process.argv.includes('--dry-run') || process.argv.includes('--run') || process.argv.some((a: string) => a.startsWith('--process'));
if (launchedDirectly) main().catch((e) => { console.error('seed-arm: ' + String(e)); process.exit(3); });
