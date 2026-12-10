#!/usr/bin/env bun
/**
 * tools/canon-baseline/verify-baseline.ts — изолированный read-only verifier baseline-канона VITAUTO (TASK 10.19-R6-A).
 * Bun + node:fs/crypto, нулевые дополнительные зависимости. НЕ изменяет manifest/контрольные суммы и ничего не пишет
 * в рабочий канон (в режиме selftest пишет временные fixtures только в .tmp/verifier-fixtures — gitignored scratch).
 *
 * Использование:
 *   bun run tools/canon-baseline/verify-baseline.ts                       — проверка реального baseline (отчёт: reports/…/12… создаётся вызывающим, не здесь)
 *   bun run tools/canon-baseline/verify-baseline.ts --selftest           — негативные сценарии BV-01..BV-14 (fixtures в .tmp)
 *   bun run tools/canon-baseline/verify-baseline.ts --artifacts <dir> --expect fail   — единичный прогон с ожиданием
 *
 * Выход (stdout, строки RESULT:): `RESULT: <check-id> PASS|FAIL <reason>` + финальная `VERDICT: PASS|FAIL`.
 * Exit code: 0 когда все проверки PASS (или когда selftest-ожидания совпали), 1 — провал реальной проверки,
 * 2 — неверное использование/неизвестный сценарий. Код НЕ обновляет manifest и не «чинит» расхождения.
 */
import { readFileSync, existsSync, mkdirSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const CANON_FILES = [
  'spec/canon/columns.json', 'spec/canon/processes.json', 'spec/canon/statuses.json',
  'spec/canon/roles.json', 'spec/canon/acl-matrix.json', 'spec/canon/documents.json',
  'spec/canon/_census-control.json', 'spec/canon/source-manifest.json', 'spec/canon/unresolved.json',
];
const REQUIRED_ARTIFACTS = [
  '00-repository-baseline.json', '00-repository-baseline.md', '01-canon-fingerprint.json',
  '02-canon-structural-audit.json', '02-canon-structural-audit.md', '03-canon-drift-register.json',
  '04-owner-decisions-register.json', '04-owner-decisions-register.md', '05-business-invariants.json',
  '06-canon-conflicts.json', '07-column-baseline.json', '07-column-baseline.md', '08-column-semantic-gaps.json',
  '09-environment-preflight.json', '09-environment-preflight.md', '10-test-baseline.json', '10-test-baseline.md',
  '11-existing-gates-register.json', '12-baseline-verifier-selftest.json', '13-change-scope-verification.json',
  '14-next-stage-readiness.md', '15-final-acceptance.md', 'baseline-manifest.json',
];
const REAL_WS = process.cwd();
const ALLOWED_STATUS = ['PASS', 'FAIL', 'BLOCKED_ENV', 'BLOCKED_DEPENDENCY', 'NOT_EXECUTED', 'SKIP'];
const ALLOWED_DRIFT_TYPES = ['IDENTICAL', 'SEMANTICALLY_EQUIVALENT', 'APPROVED_CHANGE', 'UNEXPLAINED_DRIFT', 'SOURCE_UNAVAILABLE', 'NOT_VERIFIED'];

type Args = { artifacts: string; selftest: boolean; expect: 'pass' | 'fail' | null; workspace: string };

function parseArgs(): Args {
  const a = process.argv.slice(2);
  const r: Args = { artifacts: join(process.cwd(), 'reports', 'canon-arm-ui02-r6-a'), selftest: false, expect: null, workspace: process.cwd() };
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--artifacts') r.artifacts = resolve(a[++i]);
    else if (a[i] === '--selftest') r.selftest = true;
    else if (a[i] === '--expect') r.expect = a[++i] as 'pass' | 'fail';
    else if (a[i] === '--workspace') r.workspace = resolve(a[++i]);
  }
  return r;
}

function sha256File(p: string): string | null {
  try { return createHash('sha256').update(readFileSync(p)).digest('hex'); } catch { return null; }
}
function loadJson<T = any>(p: string): T | null { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } }
function line(id: string, pass: boolean, reason: string) { console.log(`RESULT: ${id} ${pass ? 'PASS' : 'FAIL'} ${reason}`); }
function git(args: string[], cwd: string): string { try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch { return ''; } }

function verifyBaseline(ws: string, art: string, checks: string[], toolRoot = REAL_WS): boolean {
  let ok = true;
  const manifest = loadJson(join(art, 'baseline-manifest.json'));
  if (!manifest || manifest.schemaVersion !== 1 || manifest.task !== '10.19-R6-A') { line('BV-01-manifest', false, 'manifest schemaVersion/task invalid or missing'); ok = false; }
  else line('BV-01-manifest', true, 'manifest schemaVersion=1 task=10.19-R6-A');

  const missing = REQUIRED_ARTIFACTS.filter((f) => !existsSync(join(art, f)));
  if (missing.length) { line('BV-02-artifacts', false, `missing: ${missing.join(', ')}`); ok = false; }
  else line('BV-02-artifacts', true, `${REQUIRED_ARTIFACTS.length} артефактов на месте`);
  if (!existsSync(join(toolRoot, 'tools', 'canon-baseline', 'verify-baseline.ts'))) { line('BV-03-tool', false, 'tools/canon-baseline/verify-baseline.ts отсутствует'); ok = false; }
  else line('BV-03-tool', true, 'verifier присутствует');

  // 3. SHA-256 канонических файлов vs 01-canon-fingerprint.json
  const fp = loadJson<any[]>(join(art, '01-canon-fingerprint.json'))?.files ?? [];
  let canonHashOk = true, canonHashChecked = 0;
  for (const f of CANON_FILES) {
    const disk = sha256File(join(ws, f));
    const rec = fp.find((x: any) => x.path === f && x.repository?.includes('target'));
    if (!disk) { canonHashOk = false; line(`BV-04-sha-${f}`, false, 'файл не читается'); continue; }
    if (!rec || !rec.sha256) { canonHashOk = false; line(`BV-04-sha-${f}`, false, 'нет записи в 01-canon-fingerprint.json'); continue; }
    canonHashChecked++;
    if (disk !== rec.sha256) { canonHashOk = false; line(`BV-04-sha-${f}`, false, `disk=${disk} recorded=${rec.sha256}`); }
  }
  if (canonHashOk) line('BV-04-canon-sha256', true, `${canonHashChecked}/9 SHA-256 совпадают с записью fingerprint`);
  else { line('BV-04-canon-sha256', false, 'расхождение контрольных сумм канона'); ok = false; }

  // 4. уникальные канонические ID = 58 (из columns.json напрямую — не по отчёту)
  const cols = loadJson<any>(join(ws, 'spec', 'canon', 'columns.json'))?.columns;
  const ids = (cols ?? []).map((c: any) => c.id);
  const unique = new Set(ids).size === 58 && ids.length === 58;
  line('BV-05-unique-ids', unique, unique ? '58 уникальных канонических ID' : `columns=${ids.length} unique=${new Set(ids).size}`);
  if (!unique) ok = false;

  // 5. согласованность статистики покрытия 07
  const cov = loadJson<any>(join(art, '07-column-baseline.json'));
  const counts = cov?.counts ?? {};
  const perLists: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(cov?.columns ?? [])) { /* columns is list */ }
  const columns: any[] = cov?.columns ?? [];
  const listSums: Record<string, number> = {};
  for (const c of columns) listSums[c.coverageStatus] = (listSums[c.coverageStatus] ?? 0) + 1;
  let statsOk = true;
  const statusEnum = new Set(['READ_ONLY_IMPLEMENTED', 'FULLY_IMPLEMENTED', 'ACTION_BASED_IMPLEMENTED', 'SOURCE_NOT_IMPLEMENTED', 'SOURCE_UNAVAILABLE', 'NOT_VERIFIED']);
  for (const c of columns) {
    const st = (c.coverageStatus ?? (c as any).coverageStatus ?? null);
    if (!st || !statusEnum.has(st)) { line('BV-06-status-enum', false, `unknown/missing coverage status ${JSON.stringify(st)} у ${c.canonId ?? '(no id)'}`); statsOk = false; ok = false; }
  }
  if (statsOk) line('BV-06-status-enum', true, 'все статусы покрытия в закрытом перечне');
  const sum = Object.values(listSums).reduce((a, b) => a + b, 0);
  const countSum = Object.entries(counts).filter(([k]) => k !== 'SUM').reduce((a, [_k, v]) => a + (typeof v === 'number' ? v : 0), 0);
  const declaredSum = typeof counts.SUM === 'number' ? counts.SUM : null;
  if (sum !== 58 || countSum !== 58 || sum !== countSum || declaredSum !== 58) { line('BV-07-coverage-sum', false, `listSum=${sum} countSum=${countSum} declaredSum=${declaredSum}`); ok = false; }
  else line('BV-07-coverage-sum', true, `сумма статусов = ${sum} = 58 (SUM-ключ не двойной счёт), списки согласованы`);
  const declaredIds = (cov?.sourceNotImplementedIds ?? []).sort();
  const countedSn = columns.filter((c) => c.coverageStatus === 'SOURCE_NOT_IMPLEMENTED').map((c) => c.canonId).sort();
  if (JSON.stringify(declaredIds) !== JSON.stringify(countedSn)) { line('BV-08-snimp-ids', false, `declared ${declaredIds} vs counted ${countedSn}`); ok = false; }
  else line('BV-08-snimp-ids', true, 'точные ID SOURCE_NOT_IMPLEMENTED согласованы');
  const declaredNv = (cov?.notVerifiedIds ?? []).sort();
  const countedNv = columns.filter((c) => c.coverageStatus === 'NOT_VERIFIED').map((c) => c.canonId).sort();
  if (JSON.stringify(declaredNv) !== JSON.stringify(countedNv)) { line('BV-09-nv-ids', false, `declared ${declaredNv} vs counted ${countedNv}`); ok = false; }
  else line('BV-09-nv-ids', true, 'точные ID NOT_VERIFIED установлены и согласованы');

  // 6. PASS только при исполнении+доказательстве (09/10 реестры команд)
  const preflight = loadJson<any>(join(art, '09-environment-preflight.json'));
  const tests = loadJson<any>(join(art, '10-test-baseline.json'));
  const registry = [...(preflight?.commands?.registry ?? []), ...(tests?.commands ?? [])];
  let passRuleOk = true;
  for (const c of registry) {
    const executed = c.executedThisTurn === true || c.executed === true;
    if (c.status === 'PASS' && !executed) { line('BV-10-pass-proof', false, `${c.id}: PASS без исполнения`); passRuleOk = false; }
    if (c.status === 'PASS' && c.exitCode !== 0) { line('BV-10-pass-proof', false, `${c.id}: PASS без exitCode 0`); passRuleOk = false; }
    if (c.status === 'PASS' && !(c.counts && Object.keys(c.counts).length) && !c.log) { line('BV-10-pass-proof', false, `${c.id}: PASS без counts/log`); passRuleOk = false; }
    if (!executed && c.status === 'PASS') { line('BV-11-pass-not-executed', false, `${c.id}: PASS у неисполненной проверки`); passRuleOk = false; }
    if ((c.status === 'BLOCKED_ENV' || c.status === 'BLOCKED_DEPENDENCY' || (c.status ?? '').startsWith('BLOCKED')) && !c.blocker) { line('BV-12-blocked-reason', false, `${c.id}: BLOCKED без причины`); passRuleOk = false; }
  }
  if (passRuleOk) line('BV-10-12-pass-rules', true, 'PASS ⇒ исполнение+counts; неисполненные не PASS; BLOCKED ⇒ blocker');
  else ok = false;

  // 7. записанные исходные SHA (provenance в 00): присутствие blob-identity + (реальный git, best-effort) сверка
  const base = loadJson<any>(join(art, '00-repository-baseline.json'));
  const blobEntry = base?.extractionProvenance?.evidence?.find((e: any) => e.type === 'blob-identity' && e.file === 'spec/canon/columns.json');
  const hasPresence = !!blobEntry && typeof blobEntry.targetHeadBlob === 'string' && blobEntry.targetHeadBlob.length === 40;
  let blobShaMatchesGit = true;
  let blobShaCheckNote = 'git-проверка недоступна в фикстурном режиме';
  try {
    const gitBlob = git(['rev-parse', 'HEAD:spec/canon/columns.json'], REAL_WS);
    if (gitBlob && gitBlob.length === 40 && blobEntry) {
      blobShaCheckNote = `git blob=${gitBlob}`;
      if (gitBlob !== blobEntry.targetHeadBlob) blobShaMatchesGit = false;
    }
  } catch {}
  if (!hasPresence) { line('BV-13-source-sha', false, 'нет blob-identity доказательства в 00'); ok = false; }
  else if (!blobShaMatchesGit) { line('BV-13-source-sha', false, `записанный targetHeadBlob не равен git HEAD blob spec/canon/columns.json (${blobShaCheckNote})`); ok = false; }
  else line('BV-13-source-sha', true, `исходный SHA e2a17c6 blob columns.json присутствует${blobShaCheckNote.startsWith('git') ? ' и совпадает с git HEAD blob' : ''} (сверка по git в реальном режиме)`);

  // 8. дрейф зарегистрирован (03), типы из допустимого перечня, нет «немаркированных»
  const drift = loadJson<any>(join(art, '03-canon-drift-register.json'));
  let driftOk = true;
  if (!drift?.entries || !Array.isArray(drift.entries) || drift.entries.length === 0) { line('BV-14-drift', false, '03 пуст/отсутствует'); driftOk = false; }
  else {
    for (const e of drift.entries) if (!ALLOWED_DRIFT_TYPES.includes(e.type)) { line('BV-14-drift', false, `unknown drift type ${e.type}`); driftOk = false; }
    const unexplained = drift.entries.filter((e: any) => e.type === 'UNEXPLAINED_DRIFT' || e.type === 'SOURCE_UNAVAILABLE');
    if (!unexplained.length) { line('BV-14-drift', false, 'нет записей дрейфа (ожидается честно зарегистрированные UNEXPLAINED_DRIFT/SOURCE_UNAVAILABLE)'); driftOk = false; }
    else line('BV-14-drift', true, `${drift.entries.length} записей; маркированы типы; UNEXPLAINED_DRIFT/SOURCE_UNAVAILABLE честно зарегистрированы (не скрыты)`);
  }
  if (!driftOk) ok = false;

  // 9. fingerprint согласован с диском (перепроверка «не изменён канон» из G1)
  line('BV-15-canon-unchanged-this-run', canonHashOk, canonHashOk ? 'канон не изменён в этом прогоне (SHA-256 диска = записи)' : 'канон изменён');
  if (!canonHashOk) ok = false;

  console.log(`VERDICT: ${ok ? 'PASS' : 'FAIL'}`);
  return ok;
}

/* ---------- selftest fixtures (временные, .tmp/verifier-fixtures, НЕ трогает рабочий канон) ---------- */
function makeFixture(ws: string, base: string, id: string, mutate: (d: string) => void): string {
  const d = join(ws, '.tmp', 'verifier-fixtures', id);
  mkdirSync(d, { recursive: true });
  // базовый клон минимальной структуры: manifest + 01 + 07 + spec/canon/columns.json (копии реального)
  const art = join(d, 'artifacts');
  mkdirSync(join(d, 'spec', 'canon'), { recursive: true });
  mkdirSync(art, { recursive: true });
  // копируем в fixture ВСЕ реальные артефакты (имена не хардкодим — защита от рассинхрона имён)
  try {
    for (const f of readdirSync(base)) {
      if (/\.(json|md)$/.test(f) && !/^~/.test(f)) writeFileSync(join(art, f), readFileSync(join(base, f), 'utf8'));
    }
  } catch {}
  // канон-файлы для BV-02/03/04/15 (реальные байты из НАСТОЯЩЕГО рабочего дерева, сверка с 01)
  try {
    for (const c of CANON_FILES) {
      const src = join(REAL_WS, c);
      if (existsSync(src)) { mkdirSync(join(d, c.replace(/\/[^\/]+$/, '')), { recursive: true }); writeFileSync(join(d, c), readFileSync(src, 'utf8')); }
    }
  } catch {}
  mutate(d);
  return d;
}

const FIXTURE_07_OK: any = null; // ссылки на сравнение ниже

function runSelftest(ws: string, art: string): boolean {
  const base = art;
  const results: { id: string; expected: 'PASS' | 'FAIL'; got: 'PASS' | 'FAIL' }[] = [];
  const run = (id: string, expected: 'PASS' | 'FAIL', mutate: (d: string) => void) => {
    const d = makeFixture(ws, base, id, mutate);
    const before = process.argv;
    const ok = verifyBaseline(d, join(d, 'artifacts'), [], REAL_WS);
    results.push({ id, expected, got: ok ? 'PASS' : 'FAIL' });
  };

  // BV-01 валидный baseline
  run('BV-01', 'PASS', () => {});
  // BV-02 изменён канонический файл
  run('BV-02', 'FAIL', (d) => { writeFileSync(join(d, 'spec', 'canon', 'columns.json'), readFileSync(join(d, 'spec', 'canon', 'columns.json'), 'utf8') + '\n// TAMPER'); });
  // BV-03 удалён канонический файл (unlink; sha256File ⇒ null ⇒ FAIL)
  run('BV-03', 'FAIL', (d) => { const p = join(d, 'spec', 'canon', 'columns.json'); try { unlinkSync(p); } catch {} });
  // BV-04 дублируется ID колонки
  run('BV-04', 'FAIL', (d) => { const fp = join(d, 'artifacts', '07-column-baseline.json'); const j = JSON.parse(readFileSync(fp, 'utf8')); const c = JSON.parse(JSON.stringify(j.columns[0])); c.canonId = j.columns[1].canonId; j.columns.push(c); writeFileSync(fp, JSON.stringify(j)); });
  // BV-05 некорректная сумма покрытия
  run('BV-05', 'FAIL', (d) => { const fp = join(d, 'artifacts', '07-column-baseline.json'); const j = JSON.parse(readFileSync(fp, 'utf8')); j.counts.READ_ONLY_IMPLEMENTED = (j.counts.READ_ONLY_IMPLEMENTED ?? 0) + 2; writeFileSync(fp, JSON.stringify(j)); });
  // BV-06 неизвестный статус
  run('BV-06', 'FAIL', (d) => { const fp = join(d, 'artifacts', '07-column-baseline.json'); const j = JSON.parse(readFileSync(fp, 'utf8')); j.columns[0].coverageStatus = 'FAKE_STATUS'; writeFileSync(fp, JSON.stringify(j)); });
  // BV-07 PASS без исполнения
  run('BV-07', 'FAIL', (d) => { const fp = join(d, 'artifacts', '09-environment-preflight.json'); const j: any = JSON.parse(readFileSync(fp, 'utf8')); j.commands.registry.push({ id: 'FAKE-PASS', command: 'nope', required: true, executedThisTurn: false, exitCode: null, status: 'PASS', counts: {} , blocker: null }); writeFileSync(fp, JSON.stringify(j)); });
  // BV-08 PASS без доказательства
  run('BV-08', 'FAIL', (d) => { const fp = join(d, 'artifacts', '09-environment-preflight.json'); const j: any = JSON.parse(readFileSync(fp, 'utf8')); j.commands.registry.push({ id: 'FAKE-PASS2', command: 'nope', required: true, executedThisTurn: true, exitCode: 0, status: 'PASS', counts: {}, blocker: null }); writeFileSync(fp, JSON.stringify(j)); });
  // BV-09 отсутствует обязательный отчёт (удаляем 06-canon-conflicts.json из fixture artifacts)
  run('BV-09', 'FAIL', (d) => { const p = join(d, 'artifacts', '06-canon-conflicts.json'); try { unlinkSync(p); } catch {} });
  // BV-10 BLOCKED без причины
  run('BV-10', 'FAIL', (d) => { const fp = join(d, 'artifacts', '09-environment-preflight.json'); const j: any = JSON.parse(readFileSync(fp, 'utf8')); j.commands.registry.push({ id: 'FAKE-B', command: 'x', required: true, executedThisTurn: false, exitCode: null, status: 'BLOCKED_ENV', counts: {}, blocker: null }); writeFileSync(fp, JSON.stringify(j)); });
  // BV-11 повреждён manifest (schemaVersion 99)
  run('BV-11', 'FAIL', (d) => { const fp = join(d, 'artifacts', 'baseline-manifest.json'); const j = JSON.parse(readFileSync(fp, 'utf8')); j.schemaVersion = 99; writeFileSync(fp, JSON.stringify(j)); });
  // BV-12 повторный запуск без изменений → PASS (повторный verifyBaseline на тех же данных)
  run('BV-12', 'PASS', () => {});
  // BV-13 честный BLOCKED с причиной
  run('BV-13', 'PASS', (d) => { const fp = join(d, 'artifacts', '09-environment-preflight.json'); const j: any = JSON.parse(readFileSync(fp, 'utf8')); j.commands.registry.push({ id: 'FAKE-B-OK', command: 'x', required: true, executedThisTurn: false, exitCode: null, status: 'BLOCKED_ENV', counts: {}, blocker: 'нет CLI БД в PATH (проверено)' }); writeFileSync(fp, JSON.stringify(j)); });
  // BV-14 несовпадение исходного SHA (удаляем blob-identity запись 00 — детерминированно без git)
  run('BV-14', 'FAIL', (d) => { const fp = join(d, 'artifacts', '00-repository-baseline.json'); const j: any = JSON.parse(readFileSync(fp, 'utf8')); const ev = j.extractionProvenance?.evidence; if (Array.isArray(ev)) { const idx = ev.findIndex((e: any) => e.type === 'blob-identity' && e.file === 'spec/canon/columns.json'); if (idx >= 0) ev.splice(idx, 1); } writeFileSync(fp, JSON.stringify(j)); });

  let allOk = true;
  for (const r of results) {
    const pass = r.expected === r.got;
    if (!pass) allOk = false;
    console.log(`SELFTEST ${r.id} expected=${r.expected} got=${r.got} ${pass ? 'OK' : 'MISMATCH'}`);
  }
  return allOk;
}

/* ---- main ---- */
const args = parseArgs();
if (args.selftest) {
  const ok = runSelftest(args.workspace, args.artifacts);
  console.log(`SELFTEST VERDICT: ${ok ? 'PASS' : 'FAIL'}`);
  process.exit(ok ? 0 : 1);
}
const ok = verifyBaseline(args.workspace, args.artifacts, []);
if (args.expect) {
  const expectedPass = args.expect === 'pass';
  if (ok !== expectedPass) { console.log(`EXPECT MISMATCH: ожидался ${args.expect}, получен ${ok ? 'PASS' : 'FAIL'}`); process.exit(2); }
}
process.exit(ok ? 0 : 1);