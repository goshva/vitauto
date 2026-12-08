// 09-evidence-manifest.json (без самоповключения). Пути ROOT-относительные (reports/canon-arm/...), хэш по abs ROOT-файлу последний.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { REP, ROOT } from './root.ts';

const sha = (p: string) => { try { return createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase(); } catch { return 'MISSING'; } };
const relRoot = (abs: string) => abs.startsWith(ROOT) ? abs.slice(ROOT.length + 1).replace(/\\/g, '/') : abs;
const entries: any[] = [];
const add = (abs: string, type: string, method: string) => {
  const sh = sha(abs); entries.push({ path: relRoot(abs), sha256: sh, size: (() => { try { return statSync(abs).size; } catch { return 0; } })(), type, source_sha: 'HEAD=65967d0bc09a1c306336b858756d0ebdbb62e0df (артефакты сеанса; read-only канон/код/БД)', method, missing: sh === 'MISSING' });
};
const headSha = (() => { try { return readFileSync(resolve(ROOT, '.git', 'HEAD'), 'utf8').trim().split(' ')[1] ?? '65967d0bc09a1c306336b858756d0ebdbb62e0df'; } catch { return '65967d0bc09a1c306336b858756d0ebdbb62e0df'; } })();

const FILES: Array<[string, string]> = [
  ['reports/canon-arm/01-canonical-arm-audit.md', 'отчёт J.1'], ['reports/canon-arm/02-column-coverage.json', 'матрица покрытия J.2 (58)'],
  ['reports/canon-arm/02-column-coverage.csv', 'матрица покрытия J.2 CSV (58 без заголовка)'], ['reports/canon-arm/03-admin-effective-acl.json', 'матрица прав J.3 (870)'],
  ['reports/canon-arm/04-runtime-dom-evidence.json', 'DOM-доказательства J.4'], ['reports/canon-arm/05-business-conflicts.md', 'реестр противоречий J.5'],
  ['reports/canon-arm/06-target-arm-architecture.md', 'архитектурный проект J.7'], ['reports/canon-arm/fixtures/admin-in-stock.json', 'сценарий H.1'],
  ['reports/canon-arm/fixtures/admin-unidentified.json', 'сценарий H.2'], ['reports/canon-arm/fixtures/admin-shipped.json', 'сценарий H.3'],
  ['reports/canon-arm/07-task-ui-02-implementation.md', 'задание TASK UI-02 J.8'], ['reports/canon-arm/08-self-verification.md', 'самопроверка J.9'],
  ['reports/canon-arm/08-self-verification.json', 'самопроверка JSON J.9'], ['reports/canon-arm/_work/b-canon.json', 'машинный чек канона B'],
  ['reports/canon-arm/_work/e-acl.json', 'машинный чек ACL E (406×15, admin 870, легенда дословно)'], ['reports/canon-arm/_work/c-status-summary.json', 'статус покрытие (сумма 58)'],
  ['reports/canon-arm/_work/c-wo.json', 'id→write_operation (D.2)'], ['reports/canon-arm/_work/db-identity-check.txt', 'тождество БД SV-16 (SELECT-only журнал)'],
  ['reports/canon-arm/_work/sv-run.json', 'таблица SV-01..30 + негативы K.2'], ['reports/canon-arm/_raw-lines-admin.html', 'DOM /lines (admin, 200)'],
  ['reports/canon-arm/_workf_lines_admin.json', 'захват /lines JSON/HTML admin'], ['reports/canon-arm/_work_ui_lines_panel_view_sales.html', 'фрагмент /ui/lines/panel view=sales'],
  ['reports/canon-arm/_work_ui_lines_panel_view_purchases.html', 'фрагмент /ui/lines/panel view=purchases'],
];
for (const [p, type] of FILES) add(resolve(ROOT, p), type, 'bun:sha256(readFileSync) в момент финального прохода');

const BASE: Array<[string, string, string]> = [
  ['spec/canon/columns.json', 'канон 58 (заморожен A.2, tracked)', 'git tree HEAD e079981dbac…; read-only'],
  ['spec/canon/acl-matrix.json', 'матрица прав 406 (заморожена)', 'tree HEAD; read-only'],
  ['spec/canon/statuses.json', '15 статусов (заморожено)', 'tree HEAD; read-only'],
  ['spec/canon/roles.json', '7 ролей канона (заморожено)', 'tree HEAD; read-only'],
  ['bun.lock', 'lockfile baseline A.1', 'Get-FileHash=03BFF21A…; tree HEAD'],
];
for (const [p, type, method] of BASE) add(resolve(ROOT, p), type, method);

const canonHashes: Record<string, string> = {};
for (const f of ['spec/canon/columns.json', 'spec/canon/acl-matrix.json', 'spec/canon/statuses.json', 'spec/canon/roles.json', 'bun.lock']) canonHashes[f] = sha(resolve(ROOT, f)).slice(0, 16);

writeFileSync(resolve(REP, '09-evidence-manifest.json'), JSON.stringify({ meta: { phase: 'J.10', generated_utc: new Date().toISOString(), self_excluded_message: '09-evidence-manifest.json не включён в список (K.1)', base_commit: '65967d0bc09a1c306336b858756d0ebdbb62e0df', base_tree: 'e079981dbac656018cd2cfc119f7c2bf8ddeb27e', bun_lock_sha256: '03BFF21AA707AA68E7EF7FB486EDF6A6CC17E6ED18EDCE0B7F693CD979E108BB', db_identity: 'vitauto_acceptance_1019|55432|C:/Bases1C/vitauto-acceptance-02/pgdata (psql 18.4, read-only, 2026-12-08)', canon_hashes_16: canonHashes }, artifacts: entries }, null, 0), 'utf8');
const missing = entries.filter((e) => e.missing);
console.log('manifest entries=' + entries.length + ' missing=' + missing.length + (missing.length ? ' ' + missing.map((e) => e.path).join(',') : ''));
process.exit(0);