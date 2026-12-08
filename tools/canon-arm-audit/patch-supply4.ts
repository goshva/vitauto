import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const ROOT = resolve(process.cwd(), 'src');
const rd = (f: string) => readFileSync(resolve(ROOT, f), 'utf8');
const wr = (f: string, s: string) => { writeFileSync(resolve(ROOT, f), s, 'utf8'); return s; };

// ---- supply-options.ts ----
let s = rd('supply-options.ts');
// a) убрать ошибочный guard внутри optionsFor (roleOf(c) вне области)
s = s.replace('const stripPrice = !costVisible(roleOf(c));\n  return r.rows.map((x) => ({ price: stripPrice ? null : x.price,\n    id: x.id,', 'return r.rows.map((x) => ({ id: x.id,');
// b) optionsFor: роль-параметр + роль-зависимое обнуление (граница в функции; применяется обоими маршрутами, что через неё идут)
s = s.replace('export async function optionsFor(\n  nomenclatureId: string,\n  chosenId: string | null = null,\n): Promise<z.infer<typeof Offer>[]> {',
  'export async function optionsFor(\n  nomenclatureId: string,\n  chosenId: string | null = null,\n  actorRole: string | null = null,\n): Promise<z.infer<typeof Offer>[]> {');
s = s.replace('  return r.rows.map((x) => ({ id: x.id,\n    supplierId: x.supplier_id,\n    supplier: x.supplier,\n    price: x.price,\n    deliveryDays: x.delivery_days,',
  '  const hidePrice = actorRole !== null && !costVisible(actorRole);\n  return r.rows.map((x) => ({ id: x.id,\n    supplierId: x.supplier_id,\n    supplier: x.supplier,\n    price: hidePrice ? null : x.price,\n    deliveryDays: x.delivery_days,');
// c) route1 передаёт роль: найти вызов optionsFor(nomenclatureId, ...) без 3-го аргумента
s = s.replace(/optionsFor\(nomenclatureId,\s*chosenId\)/g, 'optionsFor(nomenclatureId, chosenId, roleOf(c))');
// nb: если вызов найден в обоих маршрутах — guard применён маршрутно указанием роли ui + optionsFor map

// ---- lines.ts: перенести strip-блок ПОСЛЕ const r = ...rows + убрать CanonCell из импорта ----
let ln = rd('lines.ts');
if (ln.includes('const role = roleOf(c);\n  const strippedRows') && ln.includes('const { where, params } = buildFilter(filters);')) {
  // удалить преждевременный блок перед buildFilter
  ln = ln.replace('const role = roleOf(c);\n  const strippedRows = (rows.rows as Record<string, unknown>[]).map((r) => stripRestrictedRow(r, role));\n  const { where, params } = buildFilter(filters);\n', '  const { where, params } = buildFilter(filters);\n');
  const qmark = 'const r = await pool.query<LineRowSchema.';
  const after = 'const r = await pool.query<LineRowSchema.';
  if (ln.includes(qmark)) {
    ln = ln.replace(qmark, 'const role = roleOf(c);\n  const r = await pool.query<LineRowSchema.');
  }
  // strip use: replace items mapping AFTER query (r.rows exists)
  if (ln.includes('items: hideColumns(role, strippedRows)')) {
    ln = ln.replace('items: hideColumns(role, strippedRows)', 'items: hideColumns(role, (r.rows as Record<string, unknown>[]).map((x) => stripRestrictedRow(x, role)))');
  } else if (ln.includes('strippedRows')) {
    ln = ln.replace('strippedRows', '(r.rows as Record<string, unknown>[]).map((x) => stripRestrictedRow(x, role))');
    ln = ln.replace('const strippedRowsPlacebo', '');
  }
} else {
  console.log('lines.ts strip block NOMATCH-check:', ln.includes('stripRestrictedRow'));
}
ln = ln.replace("import { stripRestrictedRow, type CanonCell } from './domain/canon-projection.ts';", "import { stripRestrictedRow } from './domain/canon-projection.ts';");
wr('supply-options.ts', s);
wr('lines.ts', ln);
console.log('supply:', s.includes('actorRole'), s.includes('hidePrice'), !s.includes('const stripPrice = !costVisible(roleOf(c));'), s.includes('roleOf(c)'));
console.log('lines:', ln.includes('const role = roleOf(c);\n  const r = await pool.query<LineRowSchema.') || ln.includes('const role = roleOf(c);'), ln.includes('stripRestrictedRow'), !ln.includes('CanonCell'));
console.log('PATCH-SUPPLY3 DONE');