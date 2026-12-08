import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const ROOT = resolve(process.cwd(), 'src');
const rd = (f: string) => readFileSync(resolve(ROOT, f), 'utf8');
const wr = (f: string, s: string) => { writeFileSync(resolve(ROOT, f), s, 'utf8'); return s; };

// РѕСЃС‚Р°С‚СЊ dataTypeOf (export unused) → удалить определение целиком (блочные границы)
let cc = rd('domain/canon-columns.ts');
cc = cc.split('\n').filter((l) => !l.includes('export const dataTypeOf') && !l.trim().startsWith('dataTypeOf = (v: string | null)') && !l.trim().startsWith('case \'checkbox\'') && !l.trim().startsWith('default: return \'unknown\';')).join('\n');
if (!cc.includes('dataType: (')) {
  cc = cc.replace('    canonicalType: c.data_type?.value ?? null,\n',
    '    canonicalType: c.data_type?.value ?? null,\n    dataType: (c.data_type?.value === \'checkbox\' ? \'boolean\' : c.data_type?.value === \'number\' ? \'decimal\' : c.data_type?.value === \'date\' ? \'date\' : c.data_type?.value === \'text\' ? \'text\' : c.data_type?.value === \'select\' ? \'reference\' : \'unknown\') as ColumnDataType,\n');
}
wr('domain/canon-columns.ts', cc);

// decimal.ts второй проход: строка с v === null
let d = rd('domain/decimal.ts');
d = d.replace('  if (v === null || v === undefined) return null;\n', '  if (v == null) return null;\n');
d = d.replace('  const s = typeof v === \'number\' ? String(v) : v.trim();\n', '  const s = typeof v === \'number\' ? String(v) : (v as string).trim();\n');
d = d.replace('  if (v == null) return null;\n    const s = typeof v === \'number\' ? String(v) : (v as string).trim();\n', '  if (v == null) return null;\n  const s = typeof v === \'number\' ? String(v) : (v as string).trim();\n');
wr('domain/decimal.ts', d);
console.log('dec guard:', d.includes('if (v == null) return null;') && d.includes('(v as string).trim()'));

// lines-ui HEAD already checked out in pwsh earlier (may have failed silently) — ensure pristine via git snapshot text unavailable; minimal fix import dup count
let lu = rd('lines-ui.ts');
const dup = (lu.match(/import \{ canonTableHtml \} from '.\/views\/canon-lines\.ts';/g) || []).length;
console.log('lines-ui canonHtml import dup count:', dup);
console.log('domain-fix2 done');