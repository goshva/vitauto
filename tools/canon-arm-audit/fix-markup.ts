import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const dec = resolve(process.cwd(), 'src', 'domain', 'decimal.ts');
let c = readFileSync(dec, 'utf8');
const old = '  const c = toCents(coefficient);\n  if (c === null) return null;\n  const k = (c - 100n) * 100n; // (k−1); ×100 → (k−1)*100 с масштабом 2: (c−100)*100/100\n  const sign = k < 0n ? -1n : 1n;\n  const abs = k < 0n ? -k : k;\n  const rounded = (abs + 50n) / 100n;\n  return fromCents(sign * rounded);';
if (c.includes(old)) {
  const rep = '  const u = toCents(coefficient); // масштаб 2: «1.15» → 115 единиц (коэффициент — не деньги)\n  if (u === null) return null;\n  const delta = (u - 100n) * 100n; // (k−1)×100\n  const sign = delta < 0n ? -1n : 1n;\n  const abs = delta < 0n ? -delta : delta;\n  const rounded = (abs + 50n) / 100n;\n  return fromCents(sign * rounded);';
  c = c.replace(old, rep);
  writeFileSync(dec, c, 'utf8');
  console.log('decimal markupPercent unit-scale REPLACED');
} else {
  console.log('decimal markup NOMATCH — lines containing:', (c.includes('(c - 100n) * 100n') ? 'formula present' : 'formula absent'), '| toCents present:', c.includes('toCents(coefficient);'));
}
// E03 изоляция: показать точную строку падения после фикса тайпо (65)
import { spawnSync } from 'node:child_process';
const r = spawnSync('C:\\Users\\User02\\AppData\\Roaming\\npm\\node_modules\\bun\\bin\\bun.exe', ['test', 'tests/canon-arm', '--timeout', '120000'], { cwd: process.cwd(), encoding: 'utf8', shell: false });
const out = (r.stdout ?? '') + (r.stderr ?? '');
const lines = out.split('\n');
for (let i = 0; i < lines.length; i++) { const l = lines[i]; if (/SV-E03|OD-ARM-06|ФАКТ/.test(l) && /fail|error/.test(l)) { for (let k = Math.max(0, i - 6); k <= Math.min(lines.length - 1, i + 14); k++) console.log('E03ctx ' + k + ': ' + lines[k]); break; } }
console.log('SUITE: ' + (out.match(/(\d+ pass|\d+ fail)/g)?.join(' ') ?? out.slice(-400)));