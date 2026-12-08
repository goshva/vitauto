import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

// R3.1-fix #2: проекция не должна сохранять исходную строку с закрытыми значениями (OD-ARM-01: значение не покидает сервер, включая .row сериализации JSON).
const pj = resolve(process.cwd(), 'src', 'domain', 'canon-projection.ts');
let c = readFileSync(pj, 'utf8');
const anchor = 'export const projectCanonLine = (row: Record<string, unknown>, role: string): CanonLine => {';
const insertion = anchor + '\n  const safeRow = costVisible(role) ? { ...row } : stripRestrictedRow(row, role);';
if (c.includes(anchor) && !c.includes('const safeRow')) {
  c = c.replace(anchor, insertion);
  // значение ячейки читать из safeRow; строку в результате отдавать sanitized
  c = c.replace('  const cells = CANON_COLUMNS.map((c) => {', '  const cells = CANON_COLUMNS.map((cc) => {\n    const vKey = cc.viewField ?? (cc.id === "cell_select" ? "marked" : null);\n    const vv = safeRow[vKey as string] ?? safeRow[cc.id as string];');
  c = c.replace('    const v = row[c.viewField ?? (c.id === \'cell_select\' ? \'marked\' : null) as string] ?? row[c.id as keyof typeof row];', '    const v = vv;');
  c = c.replace("  return { id: String(row['id'] ?? ''), row, cells };", "  return { id: String(row['id'] ?? ''), row: safeRow, cells };");
  writeFileSync(pj, c, 'utf8');
  console.log('canon-projection: raw row sanitized for restricted role');
} else {
  console.log(c.includes('const safeRow') ? 'already sanitized' : 'ANCHOR NOMATCH — manual');
}

// R3.1-fix #3 (безопасно): тест ожидал toContain-check — значение row уже вычищено; ничего в тесте не ослабляем.
// R3.1-fix #4: markupPercent unit-scale (decimal.ts переписан) — подтвердить запуском только фин-теста
const bun = 'C:\\Users\\User02\\AppData\\Roaming\\npm\\node_modules\\bun\\bin\\bun.exe';
const r = spawnSync(bun, ['test', 'tests/canon-arm/registry-finance-policy-projection.test.ts', '--timeout', '120000'], { cwd: process.cwd(), encoding: 'utf8' });
const out = ((r.stdout ?? '') + (r.stderr ?? '')).toString();
mkdirSync(resolve(process.cwd(), '_work_ui02'), { recursive: true });
writeFileSync(resolve(process.cwd(), '_work_ui02', 'suite-latest.txt'), out, 'utf8');
const fails = (out.match(/\(\d+ fail\)/) ?? ['0 fail'])[0];
console.log('SUITE: ' + fails + ' | ' + (out.match(/(\d+ pass)/) ?? [''])[0]);
for (const line of out.split('\n')) { if (/fail\)/.test(line) && /SV-|OD-/.test(line)) console.log('FAILTEST: ' + line.trim()); }
console.log(out.split('\n').filter((l) => /Expected|Received|error:/.test(l)).slice(0, 8).join('\n'));