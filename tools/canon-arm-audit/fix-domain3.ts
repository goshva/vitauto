import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const ROOT = resolve(process.cwd(), 'src');
const rd = (f: string) => readFileSync(resolve(ROOT, f), 'utf8');
const wr = (f: string, s: string) => { writeFileSync(resolve(ROOT, f), s, 'utf8'); return s; };

// 1) canon-columns.ts: вырезать всю функцию dataTypeOf целиком (regex body-aware)
let cc = rd('domain/canon-columns.ts');
const dtp = cc.indexOf('dataTypeOf');
if (dtp > 0) {
  const start = cc.lastIndexOf('\n', cc.lastIndexOf('const dataTypeOf', dtp)) < 0 ? cc.indexOf('const dataTypeOf', dtp) : cc.lastIndexOf('const dataTypeOf', dtp);
  void start;
  const b0 = cc.indexOf('const dataTypeOf');
  const b1 = cc.indexOf('export const dataTypeOf');
  const b = b1 >= 0 ? b1 : b0;
  if (b >= 0) {
    const e = cc.indexOf('\n};', cc.indexOf('{', b));
    if (e > b) { cc = cc.slice(0, Math.max(0, cc.lastIndexOf('\n', b))) + cc.slice(e + 3); }
    else { const e2 = cc.indexOf('}', cc.indexOf('{', b)); if (e2 > b) cc = cc.slice(0, b) + cc.slice(e2 + 1); }
  }
  // строка-заголовок если остаётся «export const dataTypeOf...» хвостом — вырезать до '{'
  cc = cc.split('\n').filter((l) => !l.trim().startsWith('const dataTypeOf') && !l.trim().startsWith('export const dataTypeOf') && !l.trim().startsWith('dataTypeOf =')).join('\n');
}
wr('domain/canon-columns.ts', cc);

// 2) decimal.ts toCents переписать гарантированно сужающим порядком
let d = rd('domain/decimal.ts');
const tStart = d.indexOf('export const toCents = (v: Numish): bigint | null => {');
const tEnd = d.indexOf('const fromCents', tStart > 0 ? tStart : 0);
if (tStart >= 0 && tEnd > tStart) {
  const block = `export const toCents = (v: Numish): bigint | null => {
  if (v === null || v === undefined || typeof v === 'function') return null;
  if (typeof v === 'bigint') return v * 100n;
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = typeof v === 'number' ? String(v) : (v as string).trim();
  if (!/^-?\\d+([.,]\\d{1,6})?$/.test(s)) return null;
  const neg = s.startsWith('-');
  const clean = (neg ? s.slice(1) : s).replace(',', '.');
  const [i, frac = ''] = clean.split('.');
  const cents = BigInt(i) * 100n + BigInt((frac + '00').slice(0, 2).padEnd(2, '0') || '0');
  return neg ? -cents : cents;
};

`;
  d = d.slice(0, tStart) + block + d.slice(tEnd);
}
wr('domain/decimal.ts', d);

// 3) lines-ui.ts восстановить pristine HEAD (вручную держим чистый revert: git не в bun; записать нельзя из bun fs HEAD read → используем git через child_process)
console.log('dataTypeOf after cut:', cc.includes('dataTypeOf'));
console.log('decimal block rewritten:', d.includes('typeof v !== \'string\' && typeof v !== \'number\') return null'));
console.log('decimal guard1:', d.includes('if (v === null || v === undefined'));
console.log('DOMAIN2-B');
void wr;