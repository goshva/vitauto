import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const ROOT = resolve(process.cwd(), 'src');
const rd = (f: string) => readFileSync(resolve(ROOT, f), 'utf8');
const wr = (f: string, s: string) => { writeFileSync(resolve(ROOT, f), s, 'utf8'); return s; };

// canon-auth.ts: OperationKind только тип — type-only import, effectiveCell значением
let ca = rd('domain/canon-auth.ts');
ca = ca.replace(/import \{ effectiveCell, OperationKind \} from '\.\/cell-policy\.ts';/,
  "import type { OperationKind } from './cell-policy.ts';\nimport { effectiveCell } from './cell-policy.ts';");
ca = ca.replace(/import \{ effectiveCell\} from '\.\/cell-policy\.ts';/, "import { effectiveCell } from './cell-policy.ts';");
wr('domain/canon-auth.ts', ca);

// canon-projection.ts: type-only import + drop unused const raw
let cp = rd('domain/canon-projection.ts');
cp = cp.replace("import { CANON_COLUMNS, CanonicalColumn } from './canon-columns.ts';",
  "import { CANON_COLUMNS } from './canon-columns.ts';\nimport type { CanonicalColumn } from './canon-columns.ts';");
cp = cp.replace(/  const raw = vKey \? row\[vKey\] : row\[c\.id\];\n/gm, '');
wr('domain/canon-projection.ts', cp);

// cell-policy.ts: type-only import
let cpl = rd('domain/cell-policy.ts');
cpl = cpl.replace("import { CANON_COLUMNS, CanonicalColumn } from './canon-columns.ts';",
  "import { CANON_COLUMNS } from './canon-columns.ts';\nimport type { CanonicalColumn } from './canon-columns.ts';");
wr('domain/cell-policy.ts', cpl);

// decimal.ts: null-coalesce + cast trim (TS2345 строка 15)
let d = rd('domain/decimal.ts');
d = d.replace('  if (v === null || v === undefined) return null;\n  const s = typeof v === \'number\' ? String(v) : v.trim();',
  '  if (v == null) return null;\n  const s = typeof v === \'number\' ? String(v) : (v as string).trim();');
wr('domain/decimal.ts', d);

// canon-columns.ts: stray dataType keys removed + CanonicalColumn type-only import (already rewriten clean file; guarded)
const cc = rd('domain/canon-columns.ts');
const ccLines = cc.split('\n').filter((l) => !l.trim().startsWith('dataType:') && !l.includes("dataType: c.data_type"));
wr('domain/canon-columns.ts', ccLines.join('\n'));

// lines-fields.ts: guard reapply (import + closed/doc deny + DIRECT_FORBIDDEN name exactly as exported)
let lf = rd('lines-fields.ts');
if (!lf.includes("import { DIRECT_FORBIDDEN_FIELDS } from './domain/canon-auth.ts';")) {
  lf = lf.replace("import { roleOf } from './auth.ts';", "import { roleOf } from './auth.ts';\nimport { DIRECT_FORBIDDEN_FIELDS } from './domain/canon-auth.ts';");
}
if (!lf.includes('line_closed')) {
  lf = lf.replace("  const current = await loadLine(id);",
    "  const current = await loadLine(id);\n  if (current.status === 'closed' || current.status === 'shipped' || current.status === 'return') {\n    return problemResponse(c, new Problem(409, 'line_closed', `Строка ${id} в статусе ${current.status} неизменяема (OD-ARM-02)`), 'status');\n  }\n  if (DIRECT_FORBIDDEN_FIELDS.has(field)) {\n    return problemResponse(c, new Problem(400, 'field_protected', `Поле «${field}» не редактируется напрямую: требуется операция (OD-ARM-04/07, I.5)`), field);\n  }");
}
wr('lines-fields.ts', lf);

console.log('canon-auth fixed:', !ca.includes('OperationKind'));
console.log('canon-proj raw gone:', !cp.includes('const raw = vKey'));
console.log('decimal null-guard:', d.includes('if (v == null)'));
console.log('lines-fields guard:', lf.includes('line_closed') && lf.includes('DIRECT_FORBIDDEN_FIELDS'));
console.log('DOMAIN FIX DONE');