// db/seed-arm.ts — точка входа канонического АРМ: переиспользование существующих процессных фикстур.
// GATE 5: db:seed:arm (--dry-run по умолчанию) — план БЕЗ записи в PostgreSQL; db:seed:arm:run (--run) —
// только проверенные данные, один выделенный клиент, BEGIN → проверки → INSERT → проверка → COMMIT,
// при ошибке/конфликте ROLLBACK тем же клиентом, ненулевой exit при блокере. Деструктивных операторов
// нет (GATE 7): TRUNCATE/DROP/DELETE по существующим данным отсутствуют, ON CONFLICT только DO NOTHING с
// предварительным сравнением содержимого (GATE 6). Реестр — единственный источник соответствий
// (фактические id из db/seed/nodes.sql; db/seed-arm-plan.ts источником семантики не является).
// Пароль/DATABASE_URL не выводятся никогда. DEMO| — только в текстовых полях (GATE 3), никогда в UUID.

import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadRegistryFromDisk } from './seed-arm/registry.ts';
import { summarizeSeedDir } from './seed-arm/extract.ts';
import type { ApplyPlan } from './seed-arm/integrity.ts';
import { buildApplyPlan } from './seed-arm/integrity.ts';
import { armTargetAuthorized } from './seed-arm/target-check.ts';
import { runFixtureApply } from './seed-arm/apply.ts';

const ROOT = resolve(import.meta.dir, '..');
const REPORTS_DIR = resolve(ROOT, 'reports/canon-arm-seed');
const REGISTRY_FILE = resolve(REPORTS_DIR, '19-fixture-registry.json');
const PLAN_FILE = resolve(REPORTS_DIR, '20-fixture-apply-plan.json');

export interface ArmCliResult { exitCode: number; lines: string[]; registryFile?: string; planFile?: string }

export async function armDryRun(): Promise<ArmCliResult> {
  const lines: string[] = [];
  const nodesText = readFileSync(resolve(ROOT, 'db/seed/nodes.sql'), 'utf8');
  const refsText = readFileSync(resolve(ROOT, 'db/seed/templates/refs.sql'), 'utf8');
  const reg = loadRegistryFromDisk(ROOT);
  const extract = summarizeSeedDir(ROOT);
  const plan = buildApplyPlan(nodesText, refsText, reg);
  const allProblems = [...reg.aggregates.problems, ...plan.problems];
  lines.push(`seed-arm: реестр фикстур: процессов ${reg.aggregates.processes_total}, шагов ${reg.aggregates.steps_total}, строк ${reg.records.length} (primary ${reg.aggregates.primary_rows}, additional ${reg.aggregates.additional_rows})`);
  lines.push(`seed-arm: уникальность source_line_id ${reg.aggregates.unique_source_line_ids}/142, target_line_id ${reg.aggregates.unique_target_line_ids}/142; заказы-родители: ${reg.aggregates.order_links_valid ? 'совпадают' : 'РАСХОЖДЕНИЕ'}; line_fact: ${reg.aggregates.fact_links_valid ? 'совпадают' : 'РАСХОЖДЕНИЕ'}; статусный паритет: ${reg.aggregates.status_parity ? 'да' : 'РАСХОЖДЕНИЕ'}; операции: ${reg.aggregates.distinct_operations.join('/')}`);
  lines.push(`seed-arm: категории сидов: ${Object.entries(extract.byCategory).map(([k, v]) => `${k}=${v}`).join(' ')}; файлов ${extract.files.length}`);
  lines.push(`seed-arm: план применения: ${plan.steps.length} шагов (${Object.entries(plan.counts).map(([k, v]) => `${k}=${v}`).join(' ')}), повторное использование справочников ${plan.catalog_reuse.length}`);
  lines.push(`seed-arm: проблемы плана: ${plan.problems.length}${plan.problems.length ? ' — ' + plan.problems.slice(0, 5).join(' | ') : ''}`);
  if (allProblems.length) lines.push(`seed-arm: ПРОБЛЕМЫ РЕЕСТРА: ${allProblems.length} — запуск запрещён до исправления; примеры: ${allProblems.slice(0, 5).join(' | ')}`);
  const problemsToReport = allProblems.length > 0 || plan.problems.length > 0;
  mkdirSync(REPORTS_DIR, { recursive: true });
  writeFileSync(REGISTRY_FILE, JSON.stringify(reg, null, 2) + '\n', 'utf8');
  writeFileSync(PLAN_FILE, JSON.stringify({ target: plan.target, namespace: plan.namespace, checks: plan.checks, counts: plan.counts, catalog_reuse_count: plan.catalog_reuse.length, problems: plan.problems, registry_problems: reg.aggregates.problems, step_targets: plan.steps.map((s: ApplyPlan['steps'][number]) => ({ kind: s.kind, table: s.table, target_id: s.target_id })) }, null, 2) + '\n', 'utf8');
  lines.push(`seed-arm: реестр записан в reports/canon-arm-seed/19-fixture-registry.json; план — 20-fixture-apply-plan.json (без SQL-текста вставок, без кред)`);
  lines.push(`seed-arm: dry-run ничего не менял в БД (только артефакты в reports/); запуск: db:seed:arm:run после открытия контура владельцем`);
  return { exitCode: problemsToReport ? 2 : 0, lines, registryFile: REGISTRY_FILE, planFile: PLAN_FILE };
}

export async function armRunApply(): Promise<ArmCliResult> {
  const lines: string[] = [];
  const gate = armTargetAuthorized();
  if (!gate.ok) { lines.push(`seed-arm: gate: BLOCKED: ${gate.reason}`); return { exitCode: 3, lines }; }
  const nodesText = readFileSync(resolve(ROOT, 'db/seed/nodes.sql'), 'utf8');
  const refsText = readFileSync(resolve(ROOT, 'db/seed/templates/refs.sql'), 'utf8');
  const reg = loadRegistryFromDisk(ROOT);
  const plan = buildApplyPlan(nodesText, refsText, reg);
  const registryProblems = [...reg.aggregates.problems, ...plan.problems];
  if (registryProblems.length) { lines.push(`seed-arm: реестр не валиден (${registryProblems.length}) — запуск запрещён`); return { exitCode: 2, lines }; }
  const { pool } = await import('../src/db.ts');
  const client = await pool.connect();
  try {
    const result = await runFixtureApply(client as unknown as { query: (sql: string) => Promise<{ rows?: Array<Record<string, unknown>> }> }, plan, reg);
    lines.push(`seed-arm: exit=${result.exitCode} applied=${result.applied}${result.problems.length ? ' | ' + result.problems.slice(0, 5).join(' | ') : ''}`);
    return { exitCode: result.exitCode, lines };
  } finally { client.release(); }
}

export async function runArmCli(argv: string[]): Promise<ArmCliResult> {
  const dry = argv.includes('--dry-run');
  const run = argv.includes('--run');
  if (dry || (!dry && !run)) return armDryRun();
  return armRunApply();
}

async function main(): Promise<void> {
  const result = await runArmCli(process.argv);
  for (const line of result.lines) console.log(line);
  if (result.exitCode !== 0) process.exit(result.exitCode);
}
main().catch((e) => { console.error('seed-arm: ' + String(e)); process.exit(3); });