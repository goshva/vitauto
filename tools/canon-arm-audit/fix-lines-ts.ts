import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const p = resolve(process.cwd(), 'src', 'lines.ts');
let c = readFileSync(p, 'utf8');
const broken = 'const role = roleOf(c);`n  const strippedRows = (rows.rows as Record<string, unknown>[]).map((r) => stripRestrictedRow(r, role));`n  const { where, params } = buildFilter(filters);';
const fixed = 'const role = roleOf(c);\n  const strippedRows = (rows.rows as Record<string, unknown>[]).map((r) => stripRestrictedRow(r, role));\n  const { where, params } = buildFilter(filters);';
if (c.includes(broken)) { c = c.replace(broken, fixed); writeFileSync(p, c, 'utf8'); console.log('lines.ts backtick-literals fixed'); }
else { console.log('no broken literal found; checking strip call present:', c.includes('stripRestrictedRow(r, role)')); }
// заодно verbatim строки для патчей supply/lines — none needed
console.log('DONE');