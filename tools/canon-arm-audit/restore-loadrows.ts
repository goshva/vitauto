import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const p = resolve(process.cwd(), 'src', 'lines-query.ts');
let c = readFileSync(p, 'utf8');
if (c.includes('export async function loadRows(')) { console.log('loadRows present'); process.exit(0); }
const block = `

export async function loadRows(
  operation: string,
  filters: FilterValues = {},
  limit = 100,
): Promise<Row[]> {
  const all = { ...filters, view: operation === 'purchase' ? 'purchases' : 'sales', limit, cursor: 0 } as LineFilters;
  const { where, params } = buildFilter(all);
  params.push(limit);
  const sql = LIST_SQL.replace('%WHERE%', where).replace('%LIMIT%', \`$${params.length}\`);
  const r = await pool.query<Row>(sql, params);
  return r.rows;
}
`;
c = c.replace(/\n+$/, '\n') + block + '\n';
writeFileSync(p, c, 'utf8');
console.log('loadRows restored');