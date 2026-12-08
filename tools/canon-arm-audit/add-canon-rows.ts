import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const p = resolve(process.cwd(), 'src', 'lines-query.ts');
const c = readFileSync(p, 'utf8');
if (c.includes('canonLoadRows')) { console.log('canonLoadRows already'); process.exit(0); }
// вставка ПЕРЕД export async function loadRows( (восстанавливаем единый канон-загрузчик, loadRows не трогаем)
const marker = 'export async function loadRows(';
const canon = "// GATE E/H: каноническая загрузка полной строки view (58 колонок проекции; один пакетный запрос, без N+1 (E.4)).\nexport async function canonLoadRows(operation: string, filters: Record<string, unknown> = {}, limit = 100): Promise<Record<string, unknown>[]> {\n  const all = { ...filters, view: operation === 'purchase' ? 'purchases' : 'sales', limit, cursor: 0 } as LineFilters;\n  const { where, params } = buildFilter(all);\n  params.push(limit);\n  const sql = LIST_SQL.replace('%WHERE%', where).replace('%LIMIT%', `$${params.length}`);\n  const r = await pool.query<Record<string, unknown>>(sql, params);\n  return r.rows;\n}\n\n";
if (!c.includes(marker)) { console.error('loadRows marker absent'); process.exit(4); }
writeFileSync(p, c.replace(marker, canon + marker), 'utf8');
console.log('canonLoadRows inserted');