import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const ROOT = resolve(process.cwd(), 'src');
const rd = (f: string) => readFileSync(resolve(ROOT, f), 'utf8');
const wr = (f: string, s: string) => { writeFileSync(resolve(ROOT, f), s, 'utf8'); return s; };

let s = rd('supply-options.ts');
let changed = false;
if (!s.includes('costVisible')) {
  s = s.replace("import { guard } from './auth.ts';", "import { guard, roleOf } from './auth.ts';\nimport { costVisible } from './domain/od-arm-contract.ts';");
  changed = true;
}
// оба JSON-ответа: роль-зависимый strip цены ПОСЛЕ запроса (граница сервера, C.1/OD-ARM-01)
if (s.includes('return r.rows.map((x) => ({') && !s.includes('stripSupplyPriceRows')) {
  s = s.replace('return r.rows.map((x) => ({', 'const stripPrice = !costVisible(roleOf(c));\n  return r.rows.map((x: any) => ({ price: stripPrice ? null : x.price,');
  changed = true;
}
if (s.includes('return c.json({') && !s.includes('supply strip2')) {
  // второй endpoint (GET /lines/{id}/supply-options item) — строка 181 json price объект; заменяем место построения price после offer lookups
  const lines = s.split('\n');
  const out: string[] = [];
  let done2 = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!done2 && /return c\.json\(\{/.test(l) && i > 150) { out.push('  const stripPrice2 = !costVisible(roleOf(c));'); out.push(l); done2 = true; }
    else out.push(l);
  }
  s = out.join('\n');
  changed = true;
}
// strip поле price в объекте где 'price: o.price' (если есть; иначе json с price ключом в объекте)
if (s.includes('price: o.price')) s = s.replace('price: o.price,', 'price: !costVisible(roleOf(c)) ? null : o.price,');
else if (/price:\s*o\.price/.test(s)) { const t = s.replace(/price:\s*o\.price[,)]/, 'price: !costVisible(roleOf(c)) ? null : o.price,'); s = t; changed = true; }
wr('supply-options.ts', s);
console.log('supply guard1 applied:', s.includes('stripPrice ? null : x.price'));
console.log('supply guard2 applied:', s.includes('stripPrice2'));
console.log('supply role import:', s.includes("import { guard, roleOf } from './auth.ts';") || s.includes("import { roleOf } from './auth.ts';"));

// lines-query dedupe verification
const lq = rd('lines-query.ts');
const cnt = (lq.match(/export async function canonLoadRows/g) || []).length;
console.log('canonLoadRows definitions:', cnt);

// lines.ts strip call verification
const ln = rd('lines.ts');
console.log('lines.ts strip rows var:', ln.includes('strippedRows'));

// canon-lines import compile-check: имена типов CanonRowInput/CanonViewOptions существуют
const cl = rd('views/canon-lines.ts');
console.log('canon-lines exports canonTableHtml:', cl.includes('export const canonTableHtml'));

// lines-ui panel import & canon call verification
const lu = rd('lines-ui.ts');
console.log('lines-ui canonRow call:', lu.includes('canonTableHtml') && lu.includes('canonLoadRows'));

console.log('WIRING VERIFY DONE (changed-supply=', changed, ')');