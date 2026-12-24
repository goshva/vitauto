import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

function source(path: string) {
  return readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
}

test('Витрина и генератор используют зоны ячеек из справочника', () => {
  const refs = source('db/seed/templates/refs.sql');
  const cells = new Map<string, string>();
  for (const [, cell, zone] of refs.matchAll(/\('([\da-f-]{36})',\s*'[\da-f-]{36}',\s*'([\da-f-]{36})',\s*'[^']+',\s*\d+,\s*(?:true|false)\)/gi)) {
    cells.set(cell!, zone!);
  }
  expect(cells.size).toBeGreaterThan(0);
  const generator = source('scripts/gen-showcase-seed.ts');
  const places = [...generator.matchAll(/cell: '([^']+)', zone: '([^']+)'/g)];
  expect(places.length).toBeGreaterThan(0);
  for (const [, cell, zone] of places) expect(cells.get(cell!)).toBe(zone!);
  const sql = source('db/seed/showcase.sql');
  const rows = [...sql.matchAll(/current_date,\s*'[\da-f-]{36}',\s*'([\da-f-]{36})',\s*'([\da-f-]{36})'/gi)];
  expect(rows.length).toBe((sql.match(/insert into line\s*\(/gi) ?? []).length);
  expect(rows.length).toBeGreaterThan(0);
  for (const [, cell, zone] of rows) expect(cells.get(cell!)).toBe(zone!);
});
