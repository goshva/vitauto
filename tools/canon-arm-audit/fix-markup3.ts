import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const dec = resolve(process.cwd(), 'src', 'domain', 'decimal.ts');
let c = readFileSync(dec, 'utf8');
const start = c.indexOf('export const markupPercent');
const end = c.indexOf('\n};', start);
if (start < 0 || end < 0) { console.log('markup block not found'); process.exit(2); }
const repl = `export const markupPercent = (coefficient: Numish): string | null => {
  const n = toCents(coefficient); // масштаб 2: «1.15» → 115 (=1.15 единицы, не 115 копеек-смысла)
  if (n === null) return null;
  const p = (n - 100n) * 100n; // (k−1)×100 → процент на масштабе 2 (15% → 1500 → 15.00)
  const sign = p < 0n ? -1n : 1n;
  const abs = p < 0n ? -p : p;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return \`\${sign === -1n ? '-' : ''}\${whole}.\${frac}\`;
};`;
c = c.slice(0, start) + repl + c.slice(end + 3);
writeFileSync(dec, c, 'utf8');
console.log('markupPercent rewritten (percent scale, not money scale)');
// quick self-check of the exported function via a tiny eval-free recompile + run of only finance test not needed; suite will confirm.