import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const ROOT = resolve(process.cwd(), 'src');
const rd = (f: string) => readFileSync(resolve(ROOT, f), 'utf8');
const wr = (f: string, s: string) => { writeFileSync(resolve(ROOT, f), s, 'utf8'); };

// 1) lines-query.ts: оставить ПЕРВОЕ определение canonLoadRows (то, что перед loadRows), удалить добавленный в конец дубль
let lq = rd('lines-query.ts');
const i1 = lq.indexOf('export async function canonLoadRows');
const i2 = lq.indexOf('export async function canonLoadRows', i1 + 10);
if (i2 > 0) { lq = lq.slice(0, i2).replace(/\n+$/, '\n'); wr('lines-query.ts', lq); console.log('dedup canonLoadRows cut at', i2); }
else console.log('canonLoadRows single');

// 2) supply-options.ts: импорт costVisible + guards (contains-based, устойчиво к кавычкам/отступам)
let s = rd('supply-options.ts');
if (!s.includes('costVisible')) {
  s = s.replace("import { roleOf } from './auth.ts';", "import { roleOf } from './auth.ts';\nimport { costVisible } from './domain/od-arm-contract.ts';");
}
s = s.replace('price: o.price::text,', 'price: costVisible(roleOf(c)) ? o.price::text : null,');
if (s.includes('price: r.price,')) s = s.replace('price: r.price,', 'price: costVisible(roleOf(c)) ? r.price : null,');
else if (s.includes('price: r.on_hand')) console.log('supply guard2: на r.price не найден — ручная проверка');
else { const p = s.indexOf('price: r.'); if (p > 0) { const line = s.slice(Math.max(0, s.lastIndexOf('\n', p)), s.indexOf('\n', p)); console.log('supply2 line:', line.trim()); } }
wr('supply-options.ts', s);
console.log('supply guard1 applied:', s.includes('costVisible(roleOf(c)) ? o.price::text : null'));
console.log('supply guard2 applied:', s.includes('costVisible(roleOf(c)) ? r.price : null'));

// 3) lines.ts проверить strip-применение
const ln = rd('lines.ts');
console.log('lines strip present:', ln.includes('stripRestrictedRow'));

// 4) canon-lines.ts — тип-ами заменить RowInput union совместимо с Record<string, unknown>; тривиально
console.log('CLEANUP DONE');