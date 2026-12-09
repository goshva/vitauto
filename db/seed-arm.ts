// db/seed-arm.ts — точка входа канонического АРМ (R7.2-B: реестр/план применения существующих фикстур + R7.2-C1: процесс happy).
// GATE 5: db:seed:arm (--dry-run по умолчанию) — план БЕЗ записи в PostgreSQL; db:seed:arm:run (--run) — только проверенные
// данные, один выделенный клиент, BEGIN → проверки → INSERT (параметризованно, D2) → проверка → COMMIT; ошибка/конфликт →
// ROLLBACK тем же клиентом, ненулевой exit при блокере. Деструктивных операторов нет (GATE 7). Реестр — единственный источник
// соответствий (id из db/seed/nodes.sql фактические). --process=<id>: единственный исполняемый сценарий этого этапа — happy
// (однопроцессный план: 17 шагов/18 строк + документы/движения; номенклатура изолирована); неизвестный процесс → exit 2 ДО
// записи; неполный план → problems>0 → exit 2 до подключения. Пароль/DATABASE_URL не выводятся; DEMO| — только текст.

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadRegistryFromDisk } from './seed-arm/registry.ts';
import type { ApplyPlan } from './seed-arm/integrity.ts';
import { armTargetAuthorized } from './seed-arm/target-check.ts';
import { runFixtureApply } from './seed-arm/apply.ts';
import { buildReferenceSnapshot, validateReferenceStockInvariants, assertReferenceSqlCurrent, REF_SUPPLIER_ID, REF_CONTRACT_SUPPLY_ID, REF_ORG_ID, REF_WAREHOUSE_ID, REF_CELL_ID, REF_ZONE_SM_ID, REF_ZONE_REC_ID, REF_UNIT_SHT_ID, REF_MANAGER_ID, REF_STOREKEEPER_ID, REFERENCE_STEP, REFERENCE_STEP_KEY } from './seed-arm/happy.ts';

const ROOT = resolve(import.meta.dir, '..');
const REPORTS_DIR = resolve(ROOT, 'reports/canon-arm-seed');
const REGISTRY_FILE = resolve(REPORTS_DIR, '19-fixture-registry.json');
const PLAN_FILE = resolve(REPORTS_DIR, '20-fixture-apply-plan.json');
export const HAPPY_PROCESS = 'happy';
const READY_SCENARIO = HAPPY_PROCESS; // Stage B.10: исполняется только явно выбранный готовый сценарий (эталонный снимок happy)

export interface ArmCliResult { exitCode: number; lines: string[]; registryFile?: string; planFile?: string }

function processArg(argv: string[]): string | undefined {
  const eq = argv.find((a) => a.startsWith('--process='));
  if (eq) return eq.split('=')[1] ?? undefined;
  const i = argv.indexOf('--process');
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
}
function isDry(argv: string[]): boolean { const a = [...argv]; return a.includes('--dry-run') || (!a.includes('--run') && (a.some((x) => x.startsWith('--process=')) || a.includes('--process'))); }

async function ledgerCounts(): Promise<Record<string, number>> {
  return { catalog_reuse: 10, demo_nomenclature: 1, customer_orders: 1, lines: 2, line_facts: 1, supplier_offers: 1, supplier_orders: 1, receipts: 1, batches: 1, stock_moves: 2 };
}

export async function armDryRun(argv: string[] = process.argv): Promise<ArmCliResult> {
  const lines: string[] = [];
  const process = processArg(argv);
  // Stage B.10: без явного выбора готового сценария применение запрещено — и dry-run не строит универсальный план.
  if (!process) { lines.push('seed-arm: отказ: запуск без явного выбора готового сценария запрещен (Stage B.10: --process=happy — единственный исполняемый сценарий этапа C1)'); return { exitCode: 2, lines }; }
  if (process !== READY_SCENARIO) { lines.push(`seed-arm: процесс «${process}» не поддерживается на этапе C1 — исполняется только готовый сценарий happy, применение запрещено (exit 2 до записи)`); return { exitCode: 2, lines }; }

  const reg = loadRegistryFromDisk(ROOT);
  const snapshot = buildReferenceSnapshot(ROOT);
  const { steps, ledger } = snapshot;
  const problems = [...reg.aggregates.problems, ...assertReferenceSqlCurrent(ROOT), ...validateReferenceStockInvariants(ledger), ...snapshot.problems];
  const counts: Record<string, number> = {};
  for (const s of steps) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
  lines.push(`seed-arm: эталонный снимок happy (шаг ${REFERENCE_STEP}, ${REFERENCE_STEP_KEY} «Размещение по складам», статус acceptance): ${steps.length} шагов (${Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' ')})`);
  lines.push(`seed-arm: контроль 4.3 — on_hand ${ledger.stock.on_hand} / reserved ${ledger.stock.reserved} / available ${ledger.stock.available}; поступление 12 ед. шаг 8 (приёмка K1, RCP-HAPPY-8), резерв 1 ед. шаг 9 (размещение K2); документов ${ledger.documents}, движений ${ledger.stock_movements}; заказ клиента 1, строка продажи 1, закупочная строка 1, line_fact 1 (UUID совпадает со строкой продажи)`);
  lines.push(`seed-arm: финансы эталонной строки: quantity ${ledger.finance.quantity} × rrc ${ledger.finance.rrc} × coefficient ${ledger.finance.coefficient} = sale_price ${ledger.finance.sale_price}, sale_sum ${ledger.finance.sale_sum}, cost_sum ${ledger.finance.cost_sum}; номенклатура изолирована (${ledger.demo_nomenclature.slice(0, 8)}…)`);
  lines.push(`seed-arm: реестр процессов/шагов/строк: ${reg.aggregates.processes_total}/${reg.aggregates.steps_total}/${reg.records.length}; проблемы реестра: ${reg.aggregates.problems.length}`);
  lines.push(`seed-arm: проблемы: ${problems.length}${problems.length ? ' — ' + problems.slice(0, 6).join(' | ') : ''}${problems.length ? ' — эталонный снимок неполон, применение запрещено (exit 2)' : ''}`);

  mkdirSync(REPORTS_DIR, { recursive: true });
  writeFileSync(REGISTRY_FILE, JSON.stringify(reg, null, 2) + '\n', 'utf8');
  const planJson = { target: { database: 'ui02_final_ui02r1', host: '127.0.0.1', port: 55432 }, scenario: 'happy', complete: problems.length === 0,
    counts, ledger: { sale_rows: ledger.sale_rows, purchase_rows: ledger.purchase_rows, documents: ledger.documents, stock_movements: ledger.stock_movements, on_hand: ledger.stock.on_hand, reserved: ledger.stock.reserved, available: ledger.stock.available, finance: ledger.finance, step: ledger.step, step_title: ledger.step_title },
    problems, step_targets: steps.map((s) => ({ kind: s.kind, table: s.table, target_id: s.target_id, order: s.order })) };
  writeFileSync(PLAN_FILE, JSON.stringify(planJson, null, 2) + '\n', 'utf8');
  lines.push(`seed-arm: реестр записан reports/canon-arm-seed/19-fixture-registry.json; эталонный план снимка — 20-fixture-apply-plan.json (счётчики сущностей, контроль 4.3, без SQL-текста вставок, без кред)`);
  return { exitCode: problems.length ? 2 : 0, lines, registryFile: REGISTRY_FILE, planFile: PLAN_FILE };
}

export async function armRunApply(argv: string[] = process.argv): Promise<ArmCliResult> {
  const lines: string[] = [];
  const process = processArg(argv);
  const gate = armTargetAuthorized();
  if (!gate.ok) { lines.push(`seed-arm: gate: BLOCKED: ${gate.reason}`); return { exitCode: 3, lines }; }
  if (!process || process !== READY_SCENARIO) { lines.push('seed-arm: отказ: применение без явного выбора готового сценария запрещено (Stage B.10: --process=happy --run)'); return { exitCode: 2, lines }; } // до подключения к PostgreSQL
  const dry = await armDryRun(argv);
  if (dry.exitCode !== 0) return dry; // неполный снимок — отказ ДО подключения
  const { steps, ledger, problems: snapshotProblems } = buildReferenceSnapshot(ROOT);
  if (snapshotProblems.length || dry.exitCode !== 0) return { exitCode: 2, lines: [...dry.lines, 'seed-arm: неполный план — применение запрещено до подключения'] };
  const plan = { target: { database: 'ui02_final_ui02r1', host: '127.0.0.1', port: 55432 }, namespace: 'DEMO|',
    scenario: 'happy', complete: true, checks: ['эталонный снимок: содержимое всех сущностей + stock_balance/line_totals/line_view + финансовые реквизиты (полный снимок, не только количество line)'],
    catalog_reuse: [
      { table: 'counterparty', target_id: REF_SUPPLIER_ID, content_hash: '' }, { table: 'contract', target_id: REF_CONTRACT_SUPPLY_ID, content_hash: '' },
      { table: 'organization', target_id: REF_ORG_ID, content_hash: '' }, { table: 'warehouse', target_id: REF_WAREHOUSE_ID, content_hash: '' },
      { table: 'storage_cell', target_id: REF_CELL_ID, content_hash: '' }, { table: 'warehouse_zone', target_id: REF_ZONE_SM_ID, content_hash: '' },
      { table: 'warehouse_zone', target_id: REF_ZONE_REC_ID, content_hash: '' }, { table: 'unit', target_id: REF_UNIT_SHT_ID, content_hash: '' },
      { table: 'app_user', target_id: REF_MANAGER_ID, content_hash: '' }, { table: 'app_user', target_id: REF_STOREKEEPER_ID, content_hash: '' },
    ],
    steps, counts: await ledgerCounts(), ledger, problems: [] as string[] } as ApplyPlan;
  const { pool } = await import('../src/db.ts');
  const client = await pool.connect();
  try {
    const result = await runFixtureApply(client as unknown as { query: (sql: string, values?: any[]) => Promise<{ rows?: Array<Record<string, unknown>> }> }, plan, loadRegistryFromDisk(ROOT));
    lines.push(`seed-arm: процесс ${process}: exit=${result.exitCode} applied=${result.applied}${result.problems.length ? ' | ' + result.problems.slice(0, 6).join(' | ') : ''}`);
    return { exitCode: result.exitCode, lines };
  } finally { client.release(); }
}

export async function runArmCli(argv: string[]): Promise<ArmCliResult> { return isDry(argv) ? armDryRun(argv) : armRunApply(argv); }

async function main(): Promise<void> { const result = await runArmCli(process.argv); for (const line of result.lines) console.log(line); if (result.exitCode !== 0) process.exit(result.exitCode); }
const launchedDirectly = process.argv[1]?.includes('seed-arm.ts') || process.argv.includes('--dry-run') || process.argv.includes('--run') || process.argv.some((a: string) => a.startsWith('--process'));
if (launchedDirectly) main().catch((e) => { console.error('seed-arm: ' + String(e)); process.exit(3); });
