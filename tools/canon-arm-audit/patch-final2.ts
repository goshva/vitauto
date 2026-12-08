import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const ROOT = resolve(process.cwd(), 'src');
const rd = (f: string) => readFileSync(resolve(ROOT, f), 'utf8');
const wr = (f: string, s: string) => { writeFileSync(resolve(ROOT, f), s, 'utf8'); return s; };

// supply-options.ts: (a) remove stale stripPrice guard line; (b) ensure hidePrice const present right before optionsFor map; (c) endpoint2 items gating present
let s = rd('supply-options.ts').split('\n');
const supOut: string[] = [];
let guarded = false, staleGone = false, items2 = false, offerRowsDeclared = false;
for (let i = 0; i < s.length; i++) {
  const l = s[i];
  if (l.includes('const stripPrice = !costVisible(roleOf(c));')) { staleGone = true; continue; }
  if (!guarded && l.includes('return r.rows.map((x) => ({' ) && l.includes('price:')) {
    supOut.push('  const hidePrice = actorRole !== null && !costVisible(actorRole);');
    const nl = l.replace('price: stripPrice ? null : x.price', 'price: hidePrice ? null : x.price');
    supOut.push(nl); guarded = true; continue;
  }
  if (l.includes('price: stripPrice') && l.includes('null : x.price') && guarded) {
    supOut.push(l.replace('price: stripPrice ? null : x.price', 'price: hidePrice ? null : x.price')); continue;
  }
  if (l.includes('stripPrice2') && l.includes('const ')) {
    supOut.push(l);
    supOut.push('  const offerRows2 = (offer.rows as any[]).map((x: any) => ({ ...x, price: stripPrice2 ? null : x.price }));');
    offerRowsDeclared = true; continue;
  }
  const isItems = (l.includes('items:') || l.includes('items:')) && l.includes('offer.rows');
  if (offerRowsDeclared && isItems && !l.includes('offerRows2')) { supOut.push(l.replace('offer.rows', 'offerRows2')); items2 = true; continue; }
  supOut.push(l);
}
wr('supply-options.ts', supOut.join('\n'));

// canon-auth.ts: type-only imports + drop unused OperationKind
let ca = rd('canon-auth.ts');
ca = ca.replace("import { effectiveCell, OperationKind } from './cell-policy.ts';",
  "import type { OperationKind } from './cell-policy.ts';\nimport { effectiveCell } from './cell-policy.ts';");
wr('canon-auth.ts', ca);

// canon-columns.ts: remove stray 'dataType:' keys from O map + type import CanonicalColumn
let cc = rd('canon-columns.ts');
cc = cc.replace(/dataType: c\.data_type\?\.value ?? null,\n/gm, '');
cc = cc.split('\n').filter((l) => !l.includes("dataType: 'decimal'")).join('\n');
if (cc.includes("import { CANON_COLUMNS, CanonicalColumn } from './canon-columns.ts';")) cc = cc.replace("import { CANON_COLUMNS, CanonicalColumn } from './canon-columns.ts';", "import { CANON_COLUMNS } from './canon-columns.ts';\nimport type { CanonicalColumn } from './canon-columns.ts';");
wr('canon-columns.ts', cc);

// canon-projection.ts: type-only import, drop unused raw const
let cp = rd('canon-projection.ts');
cp = cp.replace("import { CANON_COLUMNS, CanonicalColumn } from './canon-columns.ts';", "import { CANON_COLUMNS } from './canon-columns.ts';\nimport type { CanonicalColumn } from './canon-columns.ts';");
cp = cp.split('\n').filter((l) => !l.trim().startsWith('const raw = vKey ? row[vKey] : row[c.id];')).join('\n');
wr('canon-projection.ts', cp);

// cell-policy.ts: type-only import for type use
let cell = rd('cell-policy.ts');
cell = cell.replace("import { CANON_COLUMNS, CanonicalColumn } from './canon-columns.ts';", "import { CANON_COLUMNS } from './canon-columns.ts';\nimport type { CanonicalColumn } from './canon-columns.ts';");
wr('cell-policy.ts', cell);

// decimal.ts: null-coalesce narrowing
let dec = rd('decimal.ts');
dec = dec.replace('  const c = typeof v === \'number\' ? String(v) : v.trim();', '  const c = typeof v === \'number\' ? String(v) : (v as string).trim();');
wr('decimal.ts', dec);

// lines-fields.ts: fix guard call arity + import DIRECT_FORBIDDEN_FIELDS
let lf = rd('lines-fields.ts');
lf = lf.replace("import { roleOf } from './auth.ts';", "import { roleOf } from './auth.ts';\nimport { DIRECT_FORBIDDEN_FIELDS } from './domain/canon-auth.ts';");
lf = lf.replace('if (DIRECT_FORBIDDEN_FIELDS.has(field)) {\n    return problemResponse(c, new Problem(400, \'field_protected\', `Поле «${field}» не редактируется напрямую: требуется операция (OD-ARM-04/07, I.5)`), field);\n  }',
  'if (DIRECT_FORBIDDEN_FIELDS.has(field)) {\n    return problemResponse(c, new Problem(400, \'field_protected\', `Поле «${field}» не редактируется напрямую: требуется операция (OD-ARM-04/07, I.5)`));\n  }');
wr('lines-fields.ts', lf);

// lines-ui.ts: dedupe canonTableHtml import, drop unused canonLoadRows & linesTable imports, status any params
let lu = rd('lines-ui.ts');
if ((lu.match(/import { canonTableHtml } from '.\/views\/canon-lines.ts';/g) || []).length > 1) {
  lu = lu.split('\n').filter((l) => !l.includes("import { canonTableHtml } from './views/canon-lines.ts';")).slice(1).join('\n');
  // keep exactly one: re-prepend
  lu = "import { canonTableHtml } from './views/canon-lines.ts';\n" + lu;
}
lu = lu.replace("import { loadRows, canonLoadRows } from './lines-query.ts';", "import { loadRows } from './lines-query.ts';");
lu = lu.replace("import { linesTable } from './views/lines.ts';", "");
lu = lu.replace('canonTableHtml(rows.map((r: any) => r),', 'canonTableHtml(rows.map((r: any) => r),');
lu = lu.replace('STATUSES.map((s: any) => s.id)', 'STATUSES.map((s: any) => s.id)');
wr('lines-ui.ts', lu);

console.log('FIXED supply guard=' + guarded + ' staleLine=' + staleGone + ' items2=' + items2 + ' offerRows2=' + offerRowsDeclared);
console.log('surviving stripPrice guard lines: ' + rd('supply-options.ts').split('\n').filter((l) => l.includes('const stripPrice = !costVisible(roleOf(c));')).length);