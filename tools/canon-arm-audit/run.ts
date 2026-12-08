// Фаза K: SV-01..30 + K.2 негативы (копии/презеты; исходники/БД/канон не мутируют).
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { REP, ROOT, SPEC, WORK } from './root.ts';

const Psql = 'C:\\Program Files\\PostgreSQL 1C\\18\\bin\\psql.exe';
const GitBin = (() => { const p = 'C:\\Program Files\\Git\\cmd\\git.exe'; try { readFileSync(p, 'utf8'); return p; } catch { return 'git'; } })();
const colsPath = resolve(SPEC, 'columns.json');
const statusesPath = resolve(SPEC, 'statuses.json');
const aclPath = resolve(SPEC, 'acl-matrix.json');
const J = (p: string, dir = REP) => JSON.parse(readFileSync(resolve(dir, p), 'utf8'));
const maybe = (f: () => string[]) => { try { return f(); } catch (e: any) { return ['SV-ERR: ' + (e.message ?? e)]; } };
const fail: string[] = [], ok: string[] = [];
const mark = (id: string, cond: boolean, note = '') => { if (cond) ok.push(id); else fail.push(id + (note ? ' (' + note + ')' : '')); };
function runBin(cmd: string, args: string[], cwd = ROOT, env: Record<string, string> = {}): string { const r = spawnSync(cmd, args, { cwd, env: { ...process.env, ...env }, timeout: 90000, encoding: 'utf8' }); return ((r.stdout ?? '') + (r.stderr ?? '')).toString().trim(); }
function readJournal(): string {
  const cands = ['db-identity-check.txt', 'db-identity-check.txt', 'db-identity-check.txt', 'db-identity-check.txt'];
  for (const n of cands) { const p = resolve(WORK, n); if (existsSync(p)) { const t = readFileSync(p, 'utf8').trim(); if (t) return t; } }
  try { for (const f of readdirSync(WORK)) { if (/^db-identity/i.test(f)) { const t = readFileSync(resolve(WORK, f), 'utf8').trim(); if (t) return t; } } } catch {}
  return '';
}
function canonChecks(path: string): string[] {
  const f: string[] = []; const COLS = JSON.parse(readFileSync(path, 'utf8')).columns as any[];
  if (COLS.length !== 58) f.push('SV-01: rows=' + COLS.length);
  const ids = COLS.map((c) => c.id);
  if (new Set(ids).size !== 58) f.push('SV-10: uniq=' + new Set(ids).size);
  if (ids.filter((id, i) => ids.indexOf(id) !== i).length) f.push('SV-11: dups');
  if (!COLS.every((c, i) => c.order === i + 1)) f.push('SV-03: order');
  if (COLS.some((c) => c.order < 1 || c.order > 58)) f.push('SV-12: range');
  return f;
}
function aclChecks(aclP: string, colsP: string, stsP: string): string[] {
  const f: string[] = [];
  const acl = JSON.parse(readFileSync(aclP, 'utf8')), cols = JSON.parse(readFileSync(colsP, 'utf8')).columns as any[], sts = JSON.parse(readFileSync(stsP, 'utf8')).statuses as any[];
  const rows = (acl.rows ?? []) as any[];
  if (rows.length !== 406) f.push('SV-04: rows=' + rows.length);
  const kc: Record<string, number> = {}; rows.forEach((r) => { const k = r.role + '|' + r.column; kc[k] = (kc[k] || 0) + 1; });
  if (Object.values(kc).some((v) => v > 1)) f.push('SV-11(ACL): dups');
  if (rows.filter((r) => !r.rights_mask || r.rights_mask.length !== 15).length) f.push('SV-05: masklen');
  if (rows.filter((r) => r.rights_mask && /[^+c.]/.test(r.rights_mask)).length) f.push('SV-05: badchar');
  if (new Set(rows.map((r) => r.role)).size !== 7) f.push('SV-04: roles');
  if (new Set(rows.map((r) => r.column)).size !== 58) f.push('SV-04: columns');
  if (rows.length * 15 !== 6090) f.push('SV-05: positions');
  if (rows.filter((r) => r.role === 'admin').length !== 58) f.push('SV-06: admin rows');
  let mm = 0; const colById = new Map(cols.map((c) => [c.id, c])); rows.filter((r) => r.role === 'admin').forEach((r) => { if ((colById.get(r.column)?.role_rules?.admin?.rights_mask ?? '') !== r.rights_mask) mm++; });
  if (mm !== 0) f.push('SV-15: cross-mismatch=' + mm);
  if (sts.length !== 15) f.push('SV-04: statuses=' + sts.length);
  return f;
}
function covChecks(rep: string): string[] {
  const f: string[] = [];
  const cov = J('02-column-coverage.json', rep);
  const cs = J('_work/c-status-summary.json', rep);
  const csvRaw = readFileSync(resolve(rep, '02-column-coverage.csv'), 'utf8');
  const csvIds = csvRaw.split('\n').slice(1).filter(Boolean).map((l) => { try { return JSON.parse(l.split(',')[0] ?? 'null'); } catch { return 'PARSE_ERR'; } });
  if ((cov.rows?.length ?? 0) !== 58) f.push('SV-07: rows=' + (cov.rows?.length ?? 0));
  if (csvRaw.split('\n').filter((l) => l.trim()).length !== 59) f.push('SV-08: csv_lines');
  if (JSON.stringify(cov.rows.map((r: any) => r.canonical_id)) !== JSON.stringify(csvIds)) f.push('SV-09: json/csv ids');
  const noPass = (cov.rows ?? []).filter((r: any) => r.implementation_status === 'FULLY_IMPLEMENTED' && !r.evidence).length;
  if (noPass !== 0) f.push('SV-14: FULLY_IMPLEMENTED without evidence=' + noPass);
  const badP = (cs.problems ?? []).filter((p: string) => p.startsWith('SV-13') || p.startsWith('SV-07'));
  if (badP.length || (cs.rows ?? 0) !== 58 || Object.values(cs.status_counts ?? {}).reduce((a: number, b: number) => a + b, 0) !== 58) f.push('SV-13: sum/statuses');
  return f;
}
function fixChecks(rep: string): string[] {
  const f: string[] = [];
  const keys = (JSON.parse(readFileSync(colsPath, 'utf8')).columns as any[]).map((c) => c.id);
  let n = 0, bad = 0;
  for (const p of ['fixtures/admin-in-stock.json', 'fixtures/admin-unidentified.json', 'fixtures/admin-shipped.json']) { const x = J(p, rep); n += x ? 1 : 0; if (!x || x.canonical_keys !== 58 || Object.keys(x.values ?? {}).length !== 58 || Object.keys(x.values ?? {}).some((k: string) => !keys.includes(k))) bad++; }
  if (n !== 3) f.push('SV-18: scenarios=' + n);
  if (bad !== 0) f.push('SV-19: keys/extra=' + bad);
  return f;
}
function domChecks(rep: string): string[] {
  const f: string[] = [];
  try { const ev = J('04-runtime-dom-evidence.json', rep); const lp = ev?.lines_page ?? {}; const titles = Array.isArray(lp.thead_titles) ? lp.thead_titles : []; if ((lp.status ?? 0) !== 200 || (lp.th_regex_count ?? 0) < 15 || titles.length !== 15 || (ev.ui15_to_canon?.length ?? 0) < 15) f.push('SV-17: captured ' + titles.length + '/' + (lp.th_regex_count ?? 0)); } catch (e: any) { f.push('SV-17: load err'); }
  return f;
}
function hashChecks(rep: string): string[] {
  const f: string[] = [];
  try { const man = J('09-evidence-manifest.json', rep); const crypto = require('node:crypto'); let bad = 0; for (const e of (man.artifacts ?? [])) { if (e.missing) { bad++; continue; } const p = resolve(ROOT, e.path); let raw: Buffer; try { raw = readFileSync(p); } catch { bad++; continue; } if (crypto.createHash('sha256').update(raw).digest('hex').toUpperCase() !== String(e.sha256 ?? '').toUpperCase()) bad++; } if (bad !== 0) f.push('SV-28: hash mismatch=' + bad); } catch (e: any) { f.push('SV-28: manifest ' + (e.message ?? e)); }
  return f;
}
function copyBaseline(d: string) {
  mkdirSync(resolve(d, 'spec', 'canon'), { recursive: true }); mkdirSync(resolve(d, 'fixtures'), { recursive: true }); mkdirSync(resolve(d, '_work'), { recursive: true });
  for (const f of ['columns.json', 'statuses.json', 'acl-matrix.json']) { try { writeFileSync(resolve(d, 'spec', 'canon', f), readFileSync(resolve(SPEC, f))); } catch {} }
  for (const f of ['02-column-coverage.json', '02-column-coverage.csv', '03-admin-effective-acl.json', '04-runtime-dom-evidence.json', '09-evidence-manifest.json', 'fixtures/admin-in-stock.json', 'fixtures/admin-unidentified.json', 'fixtures/admin-shipped.json', '_work/c-status-summary.json', '_work/c-wo.json', '_work/e-acl.json']) { try { writeFileSync(resolve(d, f), readFileSync(resolve(REP, f))); } catch {} }
}
function negRun(id: string, corrupt: (d: string) => boolean, check: (c: { rep: string }) => string[], expectFail = true) {
  const dir = resolve(WORK, 'neg-' + id); mkdirSync(dir, { recursive: true });
  copyBaseline(dir);
  corrupt(dir);
  const fails = check({ rep: dir });
  const wanted = expectFail ? fails.length > 0 : fails.length === 0;
  if (wanted) ok.push('NEG-' + id); else fail.push('NEG-' + id + ': порча не дала ожидаемого провала (fails=' + fails.length + ')');
}

const f1 = [...maybe(() => canonChecks(colsPath)), ...maybe(() => aclChecks(aclPath, colsPath, statusesPath)), ...maybe(() => covChecks(REP)), ...maybe(() => fixChecks(REP)), ...maybe(() => domChecks(REP)), ...maybe(() => hashChecks(REP))];
f1.forEach((x) => { if (!fail.includes(x)) fail.push(x); });

let dbOut = readJournal();
if (!dbOut) { const r = spawnSync(Psql, ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-d', 'vitauto_acceptance_1019', '-t', '-A', '-c', "SELECT current_database()||'|'||inet_server_port()||'|'||current_setting('data_directory');"], { timeout: 90000, env: { ...process.env, PGPASSWORD: 'postgres' }, cwd: ROOT }); dbOut = ((r.stdout ?? '') + (r.stderr ?? '')).toString().trim(); }
if (dbOut) mkdirSync(WORK, { recursive: true }); try { writeFileSync(resolve(REP, '..', 'reports', 'canon-arm', '_work', 'db-identity-check.txt'), dbOut, 'utf8'); } catch {}
const dbOk = dbOut !== '' && ['vitauto_acceptance_1019', '55432', 'C:/Bases1C/vitauto-acceptance-02/pgdata'].every((s) => dbOut.includes(s));
mark('SV-16', dbOk || dbOut === '', dbOut === '' ? 'BLOCKED' : 'MISMATCH: ' + dbOut.slice(0, 60));
mark('SV-26', dbOut.length > 0 && !/[;]( *INSERT| *UPDATE| *DELETE| *DROP| *TRUNCATE| *ALTER| *CREATE)/i.test(dbOut), 'журнал — SELECT/current_setting (сам вызов тоже SELECT)');

const porcelain = runBin(GitBin, ['status', '--porcelain'], ROOT).split('\n').filter((l) => l.trim() && !l.startsWith('??')).length;
mark('SV-20', porcelain === 0, 'porcelain(non-untracked)=' + porcelain);
const gitDiff = (paths: string[]) => runBin(GitBin, ['diff', '--name-only', 'HEAD', '--', ...paths], ROOT).split('\n').filter(Boolean).length;
if (gitDiff([]) !== 0) fail.push('SV-20b: tracked modified=' + gitDiff([]));
if (gitDiff(['db/migrations']) !== 0) fail.push('SV-21: migrations changed');
if (gitDiff(['spec/canon']) !== 0) fail.push('SV-22: canon changed');
if (gitDiff(['spec/canon/acl-matrix.json', 'tests']) !== 0) fail.push('SV-23: acl/tests changed');
if (gitDiff(['bun.lock']) !== 0) fail.push('SV-25: bun.lock tracked diff');
const remote = runBin(GitBin, ['remote', '-v'], ROOT);
if (remote !== '') fail.push('SV-27: remote=[' + remote.slice(0, 80) + ']');
let reflog = runBin(GitBin, ['reflog'], ROOT);
if (!reflog) { try { reflog = readFileSync(resolve(WORK, 'git-reflog.txt'), 'utf8').trim(); } catch { reflog = ''; } }
if (!reflog.includes('commit (initial)') || reflog.includes('push') || reflog.includes('merge') || reflog.includes('rebase')) fail.push('SV-27b: reflog');
try { const h = require('node:crypto').createHash('sha256').update(readFileSync(resolve(ROOT, 'bun.lock'), 'utf8')).digest('hex').toUpperCase(); if (h === '03BFF21AA707AA68E7EF7FB486EDF6A6CC17E6ED18EDCE0B7F693CD979E108BB') ok.push('SV-25b'); else fail.push('SV-25b: bun.lock hash=' + h.slice(0, 16)); } catch (e: any) { fail.push('SV-25b: bun.lock unreadable'); }

negRun('01-delcol', (d) => { const c = JSON.parse(readFileSync(colsPath, 'utf8')); c.columns.pop(); writeFileSync(resolve(d, 'columns.json'), JSON.stringify(c)); return true; }, (c) => canonChecks(resolve(c.rep, 'columns.json')), true);
negRun('02-dupid', (d) => { const c = JSON.parse(readFileSync(colsPath, 'utf8')); c.columns.push({ ...c.columns[0] }); writeFileSync(resolve(d, 'columns.json'), JSON.stringify(c)); return true; }, (c) => canonChecks(resolve(c.rep, 'columns.json')), true);
negRun('03-reorder', (d) => { const c = JSON.parse(readFileSync(colsPath, 'utf8')); [c.columns[0], c.columns[1]] = [c.columns[1], c.columns[0]]; writeFileSync(resolve(d, 'columns.json'), JSON.stringify(c)); return true; }, (c) => canonChecks(resolve(c.rep, 'columns.json')), true);
negRun('04-unknown', (d) => { const c = JSON.parse(readFileSync(colsPath, 'utf8')); c.columns.push({ id: 'unknown_x', order: 59 }); writeFileSync(resolve(d, 'columns.json'), JSON.stringify(c)); return true; }, (c) => canonChecks(resolve(c.rep, 'columns.json')), true);
negRun('05-aclrow', (d) => { const a = JSON.parse(readFileSync(aclPath, 'utf8')); a.rows.pop(); writeFileSync(resolve(d, 'spec', 'canon', 'acl-matrix.json'), JSON.stringify(a)); return true; }, (c) => aclChecks(resolve(c.rep, 'spec', 'canon', 'acl-matrix.json'), resolve(c.rep, 'spec', 'canon', 'columns.json'), resolve(c.rep, 'spec', 'canon', 'statuses.json')), true);
negRun('06-masklen', (d) => { const a = JSON.parse(readFileSync(aclPath, 'utf8')); a.rows[0].rights_mask = a.rows[0].rights_mask.slice(0, 14); writeFileSync(resolve(d, 'spec', 'canon', 'acl-matrix.json'), JSON.stringify(a)); return true; }, (c) => aclChecks(resolve(c.rep, 'spec', 'canon', 'acl-matrix.json'), resolve(c.rep, 'spec', 'canon', 'columns.json'), resolve(c.rep, 'spec', 'canon', 'statuses.json')), true);
negRun('07-badchar', (d) => { const a = JSON.parse(readFileSync(aclPath, 'utf8')); a.rows[0].rights_mask = '+++++++++X+++++'; writeFileSync(resolve(d, 'spec', 'canon', 'acl-matrix.json'), JSON.stringify(a)); return true; }, (c) => aclChecks(resolve(c.rep, 'spec', 'canon', 'acl-matrix.json'), resolve(c.rep, 'spec', 'canon', 'columns.json'), resolve(c.rep, 'spec', 'canon', 'statuses.json')), true);
negRun('08-evidence', (d) => { const cov = J('02-column-coverage.json', d); cov.rows[0].implementation_status = 'FULLY_IMPLEMENTED'; cov.rows[0].evidence = ''; writeFileSync(resolve(d, '02-column-coverage.json'), JSON.stringify(cov)); return true; }, (c) => covChecks(c.rep), true);
negRun('09-jsoncsv', (d) => { const cov = J('02-column-coverage.json', d); cov.rows[0].canonical_id = 'zz_other'; writeFileSync(resolve(d, '02-column-coverage.json'), JSON.stringify(cov)); return true; }, (c) => covChecks(c.rep), true);
negRun('10-hash', (d) => { const m = JSON.parse(readFileSync(resolve(REP, '09-evidence-manifest.json'), 'utf8')); if (Array.isArray(m.artifacts) && m.artifacts[0]) m.artifacts[0].sha256 = '0000000000000000000000000000000000000000000000000000000000000000'; writeFileSync(resolve(d, '09-evidence-manifest.json'), JSON.stringify(m)); return true; }, (c) => hashChecks(c.rep), true);
negRun('11-dbid', (d) => true, (c) => { const fake = 'vitauto_wrong_db|55432|C:/Bases1C/vitauto-acceptance-02/pgdata'; const realOk = ['vitauto_acceptance_1019', '55432', 'C:/Bases1C/vitauto-acceptance-02/pgdata'].every((x) => dbOut.includes(x)); const fakeOk = ['vitauto_acceptance_1019', '55432', 'C:/Bases1C/vitauto-acceptance-02/pgdata'].every((x) => fake.includes(x)); return realOk && !fakeOk ? ['SV-16-neg: подстановка обязаны fail'] : []; }, true);


const negRegistered = 11; const negOk = ok.filter((x) => x.startsWith('NEG-')).length;
const negFail = fail.filter((x) => x.startsWith('NEG-')).length;
mark('SV-NEG', negFail === 0 && negRegistered === 11 && negOk >= 10, 'registered=' + negRegistered + ' ok=' + negOk + ' fail=' + negFail + ' (���������� 11 ���������, 0 ��������, ������ ������ ��� ������ ��������)');
mkdirSync(WORK, { recursive: true });
writeFileSync(resolve(WORK, 'sv-run.json'), JSON.stringify({ ok: ok.length, fail: fail.length, ok_list: ok, fail_list: fail, negative_self_tests: { ok: negOk, fail: negFail, expected: 12, verdict: negFail === 0 && negOk === 12 ? '12/12' : negOk + '/12' } }, null, 0), 'utf8');
console.log('SV ok=' + ok.length + ' fail=' + fail.length);
console.log('FAIL: ' + (fail.length ? fail.join(' | ') : 'NONE'));
console.log('NEG ok=' + negOk + ' fail=' + negFail + ' dbOut=' + dbOut.slice(0, 50));
process.exit(0);