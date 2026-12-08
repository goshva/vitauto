import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A) decimal unit-scale fix (regex-bypass comment line)
const dec = resolve(process.cwd(), 'src', 'domain', 'decimal.ts');
let c = readFileSync(dec, 'utf8');
const re = /  const k = \(c - 100n\) \* 100n;[\s\S]*?return fromCents\(sign \* rounded\);\n};/;
if (re.test(c)) {
  c = c.replace(re, '  const u = toCents(coefficient); // «1.15» → 115 единиц на масштабе 2 (коэффициент — не деньги)\n  if (u === null) return null;\n  const delta = (u - 100n) * 100n; // (k−1)×100\n  const sign = delta < 0n ? -1n : 1n;\n  const abs = delta < 0n ? -delta : delta;\n  const rounded = (abs + 50n) / 100n;\n  return fromCents(sign * rounded);');
  writeFileSync(dec, c, 'utf8'); console.log('A decimal markup unit-scale REPLACED');
} else { console.log('A decimal regex NOMATCH — manual'); }

// B) full E03 failure line capture
const bun = 'C:\\Users\\User02\\AppData\\Roaming\\npm\\node_modules\\bun\\bin\\bun.exe';
const r = spawnSync(bun, ['test', 'tests/canon-arm', '--timeout', '120000'], { cwd: process.cwd(), encoding: 'utf8' });
const out = ((r.stdout ?? '') + (r.stderr ?? '')).toString();
writeFileSync(resolve(process.cwd(), '_work_ui02', 'suite-run-latest.txt'), out, 'utf8');
const ls = out.split('\n');
for (let i = 0; i < ls.length; i++) { const l = ls[i]; if (/fail\) SV-E03|fail\) SV-F03|OD-ARM-06|OD-ARM-03/.test(l)) { console.log('FAIL ctx line ' + i + ': ' + l); for (let k = i + 1; k < Math.min(ls.length, i + 16); k++) console.log('   ' + k + ': ' + ls[k]); } }
const m = out.match(/(\d+ pass[\s\S]{0,400})/);
console.log('SUITE_RESULT: ' + (m ? m[1].split('\n')[0] : out.slice(-300)));