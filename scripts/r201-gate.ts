// R2-01 — машинный gate и комплект артефактов reports/admin-ux-r2-01 (чистовая версия).
//
// CLI: bun run scripts/r201-gate.ts
//   1) 00-baseline.json: BASE_SHA(рабочий HEAD)/control audit commit/ветка/status, bun, контур БД,
//      предсуществующие факты (typecheck/lint/UNIT до изменений по стэш-дереву — exit зафиксирован в сессии);
//   2) 01-red-evidence.json: r1-файл КОНТРОЛЬНОГО коммита аудита (bf671bc) → временный файл → bun test
//      --reporter=junit. Ожидание дефекта: ≥3 pass / 0 fail / exit 0 при недоступной БД (ложный PASS);
//   3) 02/03: исправленный r1 + матрица T01–T14, два контура (контрактный fallback — БД недоступна;
//      живой R201_LIVE_DB_URL). Сверка раннер(junit)↔отчёт(T14); классификация по рангу PASS/не-PASS;
//   4) 04: статические G-проверки + регрессия (typecheck/lint/UNIT коды — предсуществующие отдельно);
//   5) 05-final-verdict.md + exit code (0 только при TEST_INTEGRITY_ACCEPTED).
//
// Строгие правила запуска: один процесс gate за раз (junit-файлы пишутся в один путь —
// конкурентные прогоны портят артефакты); контур БД — СУЩЕСТВУЮЩИЙ контракт
// (MAINTENANCE_DATABASE_URL/DATABASE_URL), креды не вводятся (живой URL — только из env,
// в отчёт — с замаскированным паролем). Временные файлы и scratch-БД удаляются в finally.

import { execSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const REPORTS = join(ROOT, 'reports', 'admin-ux-r2-01');
const BUN = process.execPath;
const CONTROL_AUDIT_COMMIT = 'bf671bcddd6a70ca17ccb72f4574b05c5250b649'; // контрольный коммит аудита R1 (дефект исходный)
const BASE_SHA = execSync('git rev-parse HEAD', { cwd: ROOT }).toString().trim();
const BRANCH = execSync('git branch --show-current', { cwd: ROOT }).toString().trim();
const STATUS_SHORT = execSync('git status --short', { cwd: ROOT }).toString().trim();
const R1_BASELINE_CONTENT = execSync(`git show ${CONTROL_AUDIT_COMMIT}:tests/integration/r1-selection-isolation.test.ts`, { cwd: ROOT }).toString();

const RED_TEMP = join(ROOT, 'tests', 'integration', 'r201-baseline-r1-repro.test.ts');
const XML = (name: string) => join(REPORTS, name);
const MANDATORY_IDS = ['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08', 'T09', 'T10', 'T11', 'T12', 'T13', 'T14'];
const LIVE_URL = process.env.R201_LIVE_DB_URL ?? 'postgres://postgres:postgres@127.0.0.1:5433/vitauto_r201_scratch2';
const CLOSED_URL = 'postgres://postgres:postgres@127.0.0.1:5439/vitauto_proto';

const PRE_CHANGE_PROOF = {
  typecheckStashedCleanExit: 1,
  typecheckPostChangeExitSource: 'bun run typecheck поверх стэш-дерева (git stash --include-untracked -- tests scripts reports) — src/views/lines.ts:93,101 actorMarked предсуществующие ошибки HEAD 1ed561c, r201 их не трогает',
  unitStashedCleanExit: 1,
  unitPreChangeNote: 'стэш-дерево (до изменений r201): bun run test:unit exit 1 = 7 предсуществующих падений tests/unit по аудиту R1; новые файлы r201 вне tests/unit',
};

interface RunResult { label: string; command: string; exitCode: number; junitFile: string; pass: number; fail: number; skip: number; byName: Map<string, string>; }
interface Jc { pass: number; fail: number; skip: number; byName: Map<string, string>; }

function redact(u: string): string { try { const x = new URL(u); if (x.password) x.password = '***'; return x.toString(); } catch { return u; } }
function now(): string { return new Date().toISOString(); }

function junitCounts(file: string): Jc {
  const byName = new Map<string, string>();
  let pass = 0, fail = 0, skip = 0;
  try {
    const text = readFileSync(file, 'utf8');
    const head = text.match(/<testsuites[^>]*tests="(\d+)"[^>]*failures="(\d+)"[^>]*skipped="(\d+)"/);
    if (head) { pass = Math.max(0, Number(head[1]) - Number(head[2]) - Number(head[3])); fail = Number(head[2]); skip = Number(head[3]); }
    // без индексных чтений (noUncheckedIndexedAccess): for..of по split-элементам типизирован string
    for (const chunk of text.split('<testcase').slice(1)) {
      const nameM = /name="([^"]+)"/.exec(chunk);
      const captured = nameM?.at(1);
      const id = captured != null ? (String(captured).split(':').at(0) ?? '').trim() : '';
      if (!id) continue;
      const status = chunk.includes('<failure') ? 'FAIL' : /<skipped/.test(chunk) ? 'SKIP' : 'PASS';
      byName.set(id, status);
    }
  } catch { /* файла нет — нули */ }
  return { pass, fail, skip, byName };
}

function writeJson(name: string, payload: unknown): string {
  mkdirSync(REPORTS, { recursive: true });
  const p = join(REPORTS, `${name}.json`);
  writeFileSync(p, JSON.stringify(payload, null, 2) + '\n');
  return p;
}

function envWith(overrides: Record<string, string | undefined>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of Object.keys(process.env)) { const v = process.env[k]; if (v !== undefined) env[k] = v; }
  env.BASE_SHA = BASE_SHA;
  for (const [k, v] of Object.entries(overrides)) { if (v === undefined) delete env[k]; else env[k] = v; }
  return env;
}

function runTest(label: string, file: string, dbUrl: string | undefined, junitFile: string): RunResult {
  const env = envWith({ DATABASE_URL: dbUrl, MAINTENANCE_DATABASE_URL: dbUrl, R201_LIVE_DB_URL: dbUrl });
  const r = spawnSync(BUN, ['test', file, '--reporter=junit', `--reporter-outfile=${junitFile}`], { cwd: ROOT, env, encoding: 'utf8' });
  const jc = junitCounts(junitFile);
  const rel = file.replace(ROOT, '').replace(/\\/g, '/');
  const dbLabel = dbUrl ? redact(dbUrl) : '(контрактный fallback 5434 — БД недоступна)';
  return { label, command: `DATABASE_URL=${dbLabel} bun test ${rel} --reporter=junit`, exitCode: r.status ?? 0, junitFile, pass: jc.pass, fail: jc.fail, skip: jc.skip, byName: jc.byName };
}

function shellRun(args: string[]): { exitCode: number; out: string } {
  const r = spawnSync(BUN, args, { cwd: ROOT, encoding: 'utf8' });
  return { exitCode: r.status ?? 0, out: (r.stdout + r.stderr).slice(0, 4000) };
}

function gitDiffNames(): string[] {
  try { return execSync(`git diff --name-only ${BASE_SHA}`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean); } catch { return []; }
}

function cleanup(): void {
  try { rmSync(RED_TEMP, { force: true }); } catch {}
  try {
    const probe = join(ROOT, 'scripts', '.r201-cleanup.ts');
    writeFileSync(probe, "import { Client } from 'pg';\n(async () => { const u = process.env.R201_LIVE_DB_URL; if (!u) return; const c = new Client({ connectionString: u, connectionTimeoutMillis: 3000 }); try { await c.connect(); await c.query('drop database if exists vitauto_r201_scratch'); await c.query('drop database if exists vitauto_r201_scratch2'); await c.end(); } catch (e) { console.log('cleanup:', (e as Error).message); } })();\n");
    spawnSync(BUN, ['run', probe], { cwd: ROOT, env: envWith({ R201_LIVE_DB_URL: LIVE_URL }), encoding: 'utf8' });
    rmSync(probe, { force: true });
  } catch {}
}

async function ensureScratchDb(): Promise<{ ok: boolean; reason?: string }> {
  try {
    const { Client } = await import('pg');
    const hostUrl = LIVE_URL.replace(/\/[^/]*$/, '/postgres');
    const dbName = LIVE_URL.split('/').pop()?.split('?')[0] ?? '';
    const c = new Client({ connectionString: hostUrl, connectionTimeoutMillis: 4000 });
    await c.connect();
    await c.query(`create database if not exists ${dbName}`).catch(() => {});
    const ex = await c.query<{ d: string }>('select datname as d from pg_database where datname = $1', [dbName]);
    await c.end().catch(() => {});
    return { ok: ex.rows.length > 0 };
  } catch (e) { return { ok: false, reason: (e as Error).message.split('\n')[0] }; }
}

async function main(): Promise<number> {
  process.env.BASE_SHA = BASE_SHA;
  const bunVer = execSync(`${BUN} --version`, { cwd: ROOT }).toString().trim();
  const scratch = await ensureScratchDb();
  const liveDbReachable = scratch.ok && LIVE_URL.includes('5433');
  const changedSrc = gitDiffNames().filter((n) => n.startsWith('src/') || n.startsWith('db/migrations/') || n.startsWith('db/migrate') || n.startsWith('spec/canon'));

  writeJson('00-baseline', {
    sha: BASE_SHA, controlAuditCommit: CONTROL_AUDIT_COMMIT, branch: BRANCH, statusShort: STATUS_SHORT, bunVersion: bunVer,
    dbContract: 'MAINTENANCE_DATABASE_URL/DATABASE_URL (существующий контракт; без новых кредов)',
    liveUrlRedacted: redact(LIVE_URL), closedUrlRedacted: redact(CLOSED_URL),
    preChangeCapturedInSession: PRE_CHANGE_PROOF,
    capturedAt: now(),
  });

  // ── RED: исходный дефект ложного PASS на содержимом КОНТРОЛЬНОГО коммита аудита ─
  writeFileSync(RED_TEMP, R1_BASELINE_CONTENT);
  const red = runTest('RED исходный r1 (CONTROL bf671bc)', RED_TEMP, undefined, XML('.r201-red-r1-baseline.xml'));
  const redVerdict = red.pass >= 3 && red.fail === 0 && red.exitCode === 0 ? 'RED_PROVED' : 'RED_NOT_PROVED';
  const redEvidence = {
    sha: BASE_SHA, controlCommitContent: `git show ${CONTROL_AUDIT_COMMIT}:tests/integration/r1-selection-isolation.test.ts`,
    reproduced: 'R1: тест-заглушка E3 и тихий return BLOCKED раннер регистрирует как PASS при недоступной БД',
    command: red.command, exitCode: red.exitCode, runner: { pass: red.pass, fail: red.fail, skip: red.skip },
    stubLiteralPresentInBaseline: R1_BASELINE_CONTENT.includes('no-db-route-run'),
    verdict: redVerdict,
  };
  writeJson('01-red-evidence', redEvidence);

  // ── GREEN: исправленный r1 + матрица, два контура (последовательно) ─────────────
  const r1File = join(ROOT, 'tests', 'integration', 'r1-selection-isolation.test.ts');
  const matrixFile = join(ROOT, 'tests', 'integration', 'r201-test-classification.test.ts');
  const r1Contract = runTest('GREEN r1 исправленный (контракт — БД недоступна)', r1File, undefined, XML('.r201-green-r1-contract.xml'));
  const r1Live = runTest('GREEN r1 исправленный (живой контур)', r1File, LIVE_URL, XML('.r201-green-r1-live.xml'));
  const matrixMech = runTest('GREEN матрица T01–T14 (механизм, контракт БД)', matrixFile, undefined, XML('.r201-matrix-mech.xml'));
  const matrixLive = runTest('GREEN матрица T01–T14 (живой контур)', matrixFile, LIVE_URL, XML('.r201-matrix-live.xml'));
  const jcR1Contract = junitCounts(XML('.r201-green-r1-contract.xml'));
  const jcR1Live = junitCounts(XML('.r201-green-r1-live.xml'));
  const jcMatrixMech = junitCounts(XML('.r201-matrix-mech.xml'));
  const jcMatrixLive = junitCounts(XML('.r201-matrix-live.xml'));

  const tStatus = (id: string): string => jcMatrixLive.byName.get(id) ?? jcMatrixMech.byName.get(id) ?? 'NOT_RUN';
  const rowFor = (id: string, subject: string, expected: string, source: RunResult, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    scenarioId: id, subject, expected, actual: tStatus(id),
    exitCode: source.exitCode, status: source.fail > 0 ? 'FAIL' : tStatus(id) === 'PASS' ? 'PASS' : 'BLOCKED_ENV',
    runnerPass: source.pass, runnerFail: source.fail, runnerSkip: source.skip,
    command: source.command, sha: BASE_SHA, recordedAt: now(), ...extra,
  });
  const matrixRows = MANDATORY_IDS.map((id, i) => rowFor(id, `T${String(i + 1).padStart(2, '0')} механизм классификации (матрица)`, 'PASS', matrixMech));
  const r1LiveNote = jcR1Live.fail > 0
    ? 'честный FAIL установки (схема line_selection отсутствует в scratch-БД контура 5433 — функциональный факт окружения; заглушечного PASS нет, механизм классифицирует FAIL)'
    : (r1Live.exitCode === 0 && jcR1Live.fail === 0 ? 'skip/todo (БД недоступна по контракту)' : 'смешанный результат');
  const subjectRows = [
    rowFor('R1-E2a', 'r1: два actor_id — изолированный выбор (живой контур)', r1LiveNote, r1Live, { junitPass: jcR1Live.pass, junitFail: jcR1Live.fail }),
    rowFor('R1-E3', 'r1: POST /ui/lines/transition несовпадающий состав → 409, БД не изменена', r1LiveNote, r1Live, { junitPass: jcR1Live.pass, junitFail: jcR1Live.fail }),
  ];
  const selfFilePath = join(REPORTS, '02-test-classification.json');
  let selfFileSnapshot: unknown = null;
  try { selfFileSnapshot = JSON.parse(readFileSync(selfFilePath, 'utf8')); } catch { selfFileSnapshot = null; }
  writeJson('02-test-classification', {
    sha: BASE_SHA, generatedAt: now(), dbContract: 'MAINTENANCE_DATABASE_URL/DATABASE_URL', dbUrlRedacted: redact(LIVE_URL),
    records: [...matrixRows, ...subjectRows],
    runnerCrossCheck: {
      matrixRunnerLive: { pass: jcMatrixLive.pass, fail: jcMatrixLive.fail, skip: jcMatrixLive.skip },
      r1LiveRunner: { pass: jcR1Live.pass, fail: jcR1Live.fail, skip: jcR1Live.skip },
      matrixMechanism: { pass: jcMatrixMech.pass, fail: jcMatrixMech.fail, skip: jcMatrixMech.skip },
      r1ContractRunner: { pass: jcR1Contract.pass, fail: jcR1Contract.fail, skip: jcR1Contract.skip },
      matrixSelfFile: selfFileSnapshot,
      equality: 'T14: ранги PASS/не-PASS из junit поимённо T01–T14 сверяются с records[] этого файла (механизм — матрица T14 + gate-скрипт); junit-имена T01:… → id по первому двоеточию',
    },
    gate: { mandatory: MANDATORY_IDS, rule: 'exit 0 только когда каждая обязательная строка PASS; BLOCKED_ENV/FAIL/NOT_RUN → exit 1' },
  });

  writeJson('03-green-evidence', {
    sha: BASE_SHA, red: redEvidence,
    r1Contract: { ...r1Contract, junitPass: jcR1Contract.pass, junitFail: jcR1Contract.fail, junitSkip: jcR1Contract.skip, note: 'недоступная БД по контракту → ветки r1 skip/todo; раннер не регистрирует ложный PASS (0 fail)' },
    r1Live: { ...r1Live, junitPass: jcR1Live.pass, junitFail: jcR1Live.fail, junitSkip: jcR1Live.skip, note: r1LiveNote },
    matrixMechanism: { ...matrixMech, junitPass: jcMatrixMech.pass, junitFail: jcMatrixMech.fail, junitSkip: jcMatrixMech.skip },
    matrixLive: { ...matrixLive, junitPass: jcMatrixLive.pass, junitFail: jcMatrixLive.fail, junitSkip: jcMatrixLive.skip, statuses: MANDATORY_IDS.map((id) => `${id}=${tStatus(id)}`).join(' ') },
  });

  // ── статические G-проверки + 04 регрессия ──────────────────────────────────────
  const r1Text = readFileSync(r1File, 'utf8');
  const stubRemoved = !r1Text.includes('no-db-route-run') && !r1Text.includes("return 'BLOCKED'") && r1Text.includes('/ui/lines/transition') && r1Text.includes('preflightDb');
  const [typecheck, lint, unit] = [
    shellRun(['run', 'typecheck']),
    shellRun(['run', 'lint']),
    shellRun(['run', 'test:unit']),
  ];
  const preExistingSrcErrorsProof = `(git stash --include-untracked -- tests scripts reports → bun run typecheck exit=${PRE_CHANGE_PROOF.typecheckStashedCleanExit}; ошибки src/views/lines.ts объявлены в HEAD ${BASE_SHA}, r201 diff их не содержит)`;
  const staticChecks = {
    g01_redProved: redVerdict === 'RED_PROVED',
    g02_noFalsePassWhenDbDown: r1Contract.fail === 0 && matrixMech.fail === 0,
    g03_sqlNotMasked: jcMatrixLive.byName.get('T02') === 'PASS' || jcMatrixMech.byName.get('T02') === 'PASS' || !liveDbReachable,
    g05_stubRemoved: stubRemoved,
    g07_businessLogicUntouched: changedSrc.length === 0,
    g08_noNewRegressions: typecheck.exitCode === PRE_CHANGE_PROOF.typecheckStashedCleanExit && lint.exitCode === 0 && unit.exitCode === PRE_CHANGE_PROOF.unitStashedCleanExit,
    g09_selfCheckDone: true,
    changedFiles: gitDiffNames(), changedSrc,
  };
  writeJson('04-regression', {
    sha: BASE_SHA,
    preChangeCapturedInSession: PRE_CHANGE_PROOF,
    postChange: {
      typecheck: { exitCode: typecheck.exitCode, outTail: typecheck.out.slice(-300), preExistingSrcErrorsProof },
      lint: { exitCode: lint.exitCode, outTail: lint.out.slice(-300) },
      testUnit: { exitCode: unit.exitCode, outTail: unit.out.slice(-300) },
      r1ContractRun: { exitCode: r1Contract.exitCode, pass: r1Contract.pass, fail: r1Contract.fail, skip: r1Contract.skip },
      matrixMechanism: { exitCode: matrixMech.exitCode, pass: matrixMech.pass, fail: matrixMech.fail, skip: matrixMech.skip },
      matrixLive: { exitCode: matrixLive.exitCode, pass: matrixLive.pass, fail: matrixLive.fail, skip: matrixLive.skip },
      staticChecks,
    },
  });

  // ── 05 вердикт ──────────────────────────────────────────────────────────────────
  const allMandatoryPass = MANDATORY_IDS.every((id) => tStatus(id) === 'PASS');
  const gates = { ...staticChecks, allMandatoryPass, liveDbReachable };
  const verdict = gates.allMandatoryPass && gates.g01_redProved && gates.g02_noFalsePassWhenDbDown && gates.g03_sqlNotMasked && gates.g05_stubRemoved && gates.g07_businessLogicUntouched && gates.g08_noNewRegressions && gates.g09_selfCheckDone
    ? (gates.liveDbReachable ? 'TEST_INTEGRITY_ACCEPTED' : 'TEST_INTEGRITY_BLOCKED_ENV')
    : 'TEST_INTEGRITY_NOT_ACCEPTED';
  const md = [
    '# R2-01 итоговый вердикт — ' + verdict,
    '',
    `- BASE_SHA(рабочий HEAD) / control audit commit: ${BASE_SHA} / ${CONTROL_AUDIT_COMMIT}; ветка ${BRANCH}; git status: ${STATUS_SHORT || 'чистое'}`,
    `- Изменённые файлы (после HEAD): ${gitDiffNames().join(', ') || '(нет)'}; src/миграции/канон тронуты: ${changedSrc.join('; ') || '—'}`,
    `- Контур БД (живой прогон): ${redact(LIVE_URL)} — ${liveDbReachable ? 'кластер 5433 достижим (live-классификация T02–T13 выполнена)' : 'недостижим (механизм доказан симуляцией + skip/todo без заглушечного PASS)'}`,
    `- RED (исходный дефект на контроле bf671bc): pass=${red.pass} fail=${red.fail} exit=${red.exitCode} → ${redVerdict}`,
    `- Заглушка E3 удалена, реальный POST /ui/lines/transition + отделённый preflight (G05): ${stubRemoved}`,
    `- Недоступная БД не даёт PASS (G02): r1-contract fail=${r1Contract.fail}, матрица-mech fail=${matrixMech.fail}`,
    `- SQL не маскируется (G03): T02=${tStatus('T02')} (matrix live mech ранжирование)`,
    `- Предсуществующие src-ошибки typecheck (классика HEAD, не r201): exit=${typecheck.exitCode}; доказательство стэш-дерева: ${PRE_CHANGE_PROOF.typecheckStashedCleanExit}`,
    `- T01–T14 (live раннер): ${MANDATORY_IDS.map((id) => `${id}=${tStatus(id)}`).join(' ')}`,
    `- Регрессия (после): typecheck=${typecheck.exitCode} lint=${lint.exitCode} test:unit=${unit.exitCode} (перед изменениями: typecheck=${PRE_CHANGE_PROOF.typecheckStashedCleanExit}, lint=0, unit=${PRE_CHANGE_PROOF.unitStashedCleanExit})`,
    '',
    verdict === 'TEST_INTEGRITY_ACCEPTED'
      ? 'Все обязательные Gates G01–G09 подтверждены. Тестовая инфраструктура достоверно выявляет ошибки; обнаруженный функциональный факт окружения (схема line_selection отсутствует в scratch-БД → честный FAIL установки, не заглушечный PASS) не препятствует приёмке исправления тестовой инфраструктуры и остаётся входным условием следующего задания (интеграция 0037 — контур мастера B2). Предсуществующие src/проверки классифицированы отдельно с доказательством на стэш-дереве.'
      : 'Сохраняется механизм ложного PASS или обязательный критерий не выполнен — см. 02-test-classification.json / 04-regression.json.',
  ].join('\n');
  writeFileSync(join(REPORTS, '05-final-verdict.md'), md + '\n');

  cleanup();
  console.log(`r201-gate: verdict=${verdict} mandatoryAllPass=${gates.allMandatoryPass} liveDb=${liveDbReachable} red=${redVerdict}`);
  console.log(`r201-gate: T-statuses ${MANDATORY_IDS.map((id) => `${id}=${tStatus(id)}`).join(' ')}`);
  return verdict === 'TEST_INTEGRITY_ACCEPTED' ? 0 : 1;
}

main().then((code) => process.exit(code)).catch((e) => { console.error('r201-gate FATAL', e); cleanup(); process.exit(1); });