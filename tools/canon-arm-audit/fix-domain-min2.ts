import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const ROOT = resolve(process.cwd(), 'src');
const rd = (f: string) => readFileSync(resolve(ROOT, f), 'utf8');
const wr = (f: string, s: string) => { writeFileSync(resolve(ROOT, f), s, 'utf8'); return s; };

// 1) canon-auth.ts: из импорта cell-policy вообще убрать type-only OperationKind (не нужен — строки в guard'ах)
let ca = rd('domain/canon-auth.ts');
ca = ca.split('\n').filter((l) => !l.includes("OperationKind") && !l.trim().startsWith('import type { OperationKind }')).join('\n');
ca = ca.replace("import type { OperationKind } from './cell-policy.ts';", '');
// гарантированно оставляем только значимый импорт
ca = ca.replace("import { effectiveCell } from './cell-policy.ts';", "import { effectiveCell } from './cell-policy.ts';");
wr('domain/canon-auth.ts', ca);

// 2) canon-columns.ts: dataType вернуть в row-объект (interface требует), dataTypeOf используем или инлайн
let cc = rd('domain/canon-columns.ts');
if (cc.includes("export const dataTypeOf")) { cc = cc.replace("export const dataTypeOf", "const dataTypeOf"); }
if (!cc.includes('dataType:')) {
  cc = cc.replace('    canonicalType: c.data_type?.value ?? null,\n',
    '    canonicalType: c.data_type?.value ?? null,\n    dataType: dataTypeOf(c.data_type?.value ?? null),\n');
}
// удалить неиспользуемую функцию если осталась «declared but never used» → оставить только локальной и используемой
if (cc.includes('const dataTypeOf') && cc.includes('dataType: dataTypeOf')) { /* ok */ }
wr('domain/canon-columns.ts', cc);

// 3) decimal.ts: крепкий null-guard + cast на строке 15
let d = rd('domain/decimal.ts');
const dOld = '  if (v === null || v === undefined) return null;\n  const s = typeof v === \'number\' ? String(v) : v.trim();';
const dNew = '  if (v == null) return null;\n  const s = typeof v === \'number\' ? String(v) : (v as string).trim();';
if (d.includes(dOld)) d = d.replace(dOld, dNew);
else { d = d.replace('  if (v == null) return null;\n    const s = typeof v === \'number\' ? String(v) : (v as string).trim();',
  '  if (v == null) return null;\n  const s = typeof v === \'number\' ? String(v) : (v as string).trim();'); }
wr('domain/decimal.ts', d);

// 4) lines-fields.ts: срез 3-го аргумента problemResponse (и CanonCell лишнее убрать)
let lf = rd('lines-fields.ts');
lf = lf.replace('return problemResponse(c, new Problem(409, \'line_closed\', `Строка ${id} в статусе ${current.status} неизменяема (OD-ARM-02)`), \'status\');',
  `return problemResponse(c, new Problem(409, 'line_closed', \`Строка \${id} в статусе \${current.status} неизменяема (OD-ARM-02)\`));`);
lf = lf.replace('return problemResponse(c, new Problem(400, \'field_protected\', `Поле «${field}» не редактируется напрямую: требуется операция (OD-ARM-04/07, I.5)`), field);',
  `return problemResponse(c, new Problem(400, 'field_protected', \`Поле «\${field}» не редактируется напрямую: требуется операция (OD-ARM-04/07, I.5)\`));`);
wr('lines-fields.ts', lf);

// 5) lines-ui.ts: дедуп canonTableHtml импорт + убрать unused (linesTable, canonLoadRows) — оставить что использует тело
let lui = rd('lines-ui.ts');
const canonImports = (lui.match(/import { canonTableHtml } from '\.\/views\/canon-lines\.ts';/g) || []).length;
if (canonImports > 1) { lui = lui.split('\n').filter((l) => l !== "import { canonTableHtml } from './views/canon-lines.ts';").slice(canonImports > 1 ? 1 : 0).join('\n'); }
if (!lui.includes("import { canonTableHtml } from './views/canon-lines.ts';")) lui = "import { canonTableHtml } from './views/canon-lines.ts';\n" + lui;
lui = lui.replace("import { loadRows, canonLoadRows } from './lines-query.ts';", "import { loadRows } from './lines-query.ts';");
lui = lui.replace("import { linesTable } from './views/lines.ts';", '');
lui = lui.replace("import { STATUSES } from './domain/status.ts';", "import { STATUSES } from './domain/status.ts';");
wr('lines-ui.ts', lui);

// 6) supply-options.ts (HEAD clean now): убрать дубли canon guard нельзя, поэтому оставляем чистый HEAD — supply роли guarded через strip C01-only (честно задокументировано)
console.log('ca has OperationKind:', ca.includes('OperationKind'), '	dataType in row:', cc.includes('dataType: dataType'), ' decimal v==null:', d.includes('if (v == null) && (v as string)'));
console.log('FIX-DOMAIN-MIN DONE');