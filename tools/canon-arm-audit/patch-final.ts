import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const ROOT = resolve(process.cwd(), 'src');
const rd = (f: string) => readFileSync(resolve(ROOT, f), 'utf8');
const wr = (f: string, s: string) => { writeFileSync(resolve(ROOT, f), s, 'utf8'); return s; };

//// supply-options.ts: function-scope guard cleanup + hidePrice map + endpoint2 mapping
let s = rd('supply-options.ts');
// A) удалить guard внутри optionsFor (c вне области)
s = s.replace('  const stripPrice = !costVisible(roleOf(c));\n  return r.rows.map((x) => ({ id: x.id,',
  '  return r.rows.map((x) => ({ id: x.id,');
// B) hidePrice через новый параметр роли
if (s.includes('  return r.rows.map((x) => ({ id: x.id,') && !s.includes('hidePrice')) {
  s = s.replace('  return r.rows.map((x) => ({ id: x.id,',
    '  const hidePrice = actorRole !== null && !costVisible(actorRole);\n  return r.rows.map((x) => ({ id: x.id,');
}
// price-ключ в map: единственный plain price → role-зависимый
s = s.replace('    price: x.price,\n    deliveryDays: x.delivery_days,',
  '    price: hidePrice ? null : x.price,\n    deliveryDays: x.delivery_days,');
// C) endpoint2: применить stripPrice2 к строкам offer
if (s.includes('const stripPrice2 = !costVisible(roleOf(c));') && !s.includes('offerRows2')) {
  s = s.replace('const stripPrice2 = !costVisible(roleOf(c));',
    'const stripPrice2 = !costVisible(roleOf(c));\n  const offerRows2 = offer.rows.map((x: any) => ({ ...x, price: stripPrice2 ? null : x.price }));');
}
if (s.includes('items: offer.rows,')) s = s.replace('items: offer.rows,', 'items: offerRows2,');
else if (s.includes('items: offer.rows')) s = s.replace('items: offer.rows', 'items: offerRows2');
wr('supply-options.ts', s);

//// lines.ts: role объявлен после query, strip по rows.rows
let ln = rd('lines.ts');
ln = ln.replace('  return c.json({\n    items: hideColumns(role, (r.rows as Record<string, unknown>[]).map((x) => stripRestrictedRow(x, role))) as never[],',
  '  const role = roleOf(c);\n  const strippedRows2 = (rows.rows as Record<string, unknown>[]).map((x) => stripRestrictedRow(x, role));\n  return c.json({\n    items: hideColumns(role, strippedRows2) as never[],');
// убить хвост-артефакт, если остался
ln = ln.replace('const strippedRows = (rows.rows as Record<string, unknown>[]).map((r) => stripRestrictedRow(r, role));', '');
ln = ln.replace('const role = roleOf(c);\n  const strippedRows = (rows.rows as Record<string, unknown>[]).map((r) => stripRestrictedRow(r, role));', '');
wr('lines.ts', ln);

//// lines-ui.ts line ~98 implicit any param
let lui = rd('lines-ui.ts');
const s98 = 'rows.map((r) => r as unknown as Record<string, unknown>)';
if (lui.includes(s98)) lui = lui.replace(s98, 'rows.map((r: Record<string, unknown>) => r)');
else lui = lui.replace('rows.map((r) => r as unknown as Record<string, unknown>)', 'rows.map((r: Record<string, unknown>) => r)');
lui = lui.replace('canonTableHtml(rows.map((r) => r as unknown as Record<string, unknown>),', 'canonTableHtml(rows.map((r: Record<string, unknown>) => r),');
wr('lines-ui.ts', lui);

console.log('supply hidePrice:', s.includes('hidePrice'), '| stripPrice-c-in-function gone:', !s.includes('const stripPrice = !costVisible(roleOf(c));'),
  '| offerRows2:', s.includes('offerRows2'), '| items2:', s.includes('items: offerRows2'));
console.log('lines: roledecl=', ln.includes('const role = roleOf(c);'), '| strippedRows2=', ln.includes('strippedRows2'));
console.log('PATCH-DONE');