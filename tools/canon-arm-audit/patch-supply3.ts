import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const p = resolve(process.cwd(), 'src', 'supply-options.ts');
let c = readFileSync(p, 'utf8');

// 1) удалить вторую копию 'price: x.price,' в map первого endpoint (остаётся stripe-версия выше)
let fixed = 0;
c = c.replace(/\n    price: x\.price,\n/g, () => { if (++fixed > 1) return '\n'; return '\n    price: x.price,\n'; });
// правильнее: в объекте handler1 дважды price — оставить только stripe-ключи; удалить первое вхождение с простым price после id-блока:
const simplePricePlain = c.indexOf('    price: x.price,\n');
const stripeLine = c.indexOf('price: stripPrice ? null : x.price');
if (simplePricePlain > 0) { const nl = c.slice(0, simplePricePlain).lastIndexOf('\n') >= 0; c = c.slice(0, simplePricePlain) + c.slice(simplePricePlain + '    price: x.price,\n'.length); fixed++; }

// 2) endpoint2: role-guard применяется к rows перед json (stripPrice2 становится used)
if (c.includes('if (!costVisible(roleOf(c))) { const rows') ) { } // legacy marker - skip
if (c.includes('const stripPrice2') && c.includes('return c.json({\n      lineId:')) {
  // уже вставлено: оставляем, но mapping не создан — заменить return на использование soRows
  c = c.replace('return c.json({\n      lineId:', 'const soRowsEndpoint2 = (offer.rows as any[]).map((x) => ({ ...x, price: stripPrice2 ? null : x.price }));\n  return c.json({\n      lineId:');
  c = c.replace('items: offer.rows,', 'items: soRowsEndpoint2,');
} else if (c.includes('return c.json({\n      lineId:') && !c.includes('const stripPrice2')) {
  c = c.replace('return c.json({\n      lineId:', 'const stripPrice2 = !costVisible(roleOf(c));\n  const soRowsEndpoint2 = (offer.rows as any[]).map((x) => ({ ...x, price: stripPrice2 ? null : x.price }));\n  return c.json({\n      lineId:');
  c = c.replace('items: offer.rows,', 'items: soRowsEndpoint2,');
} else if (c.includes('items: offer.rows,') && c.includes('const stripPrice2')) {
  c = c.replace('items: offer.rows,', 'items: soRowsEndpoint2,');
}
writeFileSync(p, c, 'utf8');
console.log('supply-options patched simplePriceRemoved=' + fixed + ' hasStripPrice=' + c.includes('stripPrice') + ' hasStripPrice2=' + c.includes('stripPrice2') + ' soRows=' + c.includes('soRowsEndpoint2'));