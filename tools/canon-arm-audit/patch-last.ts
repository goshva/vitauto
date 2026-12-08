import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const ROOT = resolve(process.cwd(), 'src');
const rd = (f: string) => readFileSync(resolve(ROOT, f), 'utf8');
const wr = (f: string, s: string) => { writeFileSync(resolve(ROOT, f), s, 'utf8'); return s; };

// supply-options.ts — fully deterministic line rewrite of the two handlers
let sup = rd('supply-options.ts').split('\n');
const out: string[] = [];
let actorUsed = false;
for (let i = 0; i < sup.length; i++) {
  const l = sup[i];
  if (l.includes('const stripPrice = !costVisible(roleOf(c));')) continue; // remove stale function-scope guard
  if (l.includes('export async function optionsFor(') && !l.includes('actorRole:')) {
    // signature: add 3rd param
    out.push(l.replace('chosenId: string | null = null,', 'chosenId: string | null = null,\n  actorRole: string | null = null,'));
    continue;
  }
  if (!actorUsed && l.includes('return r.rows.map((x) => ({')) {
    out.push('  const hidePrice = actorRole !== null && !costVisible(actorRole);');
    out.push(l);
    actorUsed = true;
    continue;
  }
  if (l.includes('price: stripPrice ? null : x.price')) { out.push(l.replace('price: stripPrice ? null : x.price', 'price: hidePrice ? null : x.price')); continue; }
  if (l.includes('const stripPrice2 = !costVisible(roleOf(c));')) {
    out.push(l);
    out.push('  const offerRows2 = offer.rows.map((x: any) => ({ ...x, price: stripPrice2 ? null : x.price }));');
    continue;
  }
  if (l.includes('items: offer.rows') || (l.includes('items:') && l.includes('offer.rows'))) { out.push(l.split('items:').join('items: offerRows2 // gated')); continue; }
  out.push(l);
}
wr('supply-options.ts', out.join('\n'));
console.log('supply: actorRole introduced=' + out.some((x) => x.includes('actorRole: string | null')), 'hidePrice const=' + out.some((x) => x.includes('const hidePrice')), 'guarded map=' + out.some((x) => x.includes('price: hidePrice')), 'offerRows2=' + out.some((x) => x.includes('const offerRows2')));

// lines-ui.ts — import STATUSES + cast map + s:any
let ui = rd('lines-ui.ts');
if (!ui.includes("import { STATUSES } from './domain/status.ts';")) {
  ui = ui.replace("import { canonTableHtml } from './views/canon-lines.ts';", "import { canonTableHtml } from './views/canon-lines.ts';\nimport { STATUSES } from './domain/status.ts';");
}
ui = ui.replace('rows.map((r) => r as unknown as Record<string, unknown>)', 'rows.map((r: any) => r)');
ui = ui.replace('rows.map((r: Record<string, unknown>) => r)', 'rows.map((r: any) => r)');
ui = ui.replace('canonTableHtml(rows.map((r) => r),', 'canonTableHtml(rows.map((r: any) => r),');
ui = ui.replace('STATUSES.map((s) => s.id)', 'STATUSES.map((s: any) => s.id)');
ui = ui.replace('.map((s) =>', '.map((s: any) =>');
ui = ui.replace('.map(s =>', '.map((s: any) =>');
// canonTableHtml accepting any[] rows to remove row-map friction
const canonP = resolve(ROOT, 'views', 'canon-lines.ts');
let cv = readFileSync(canonP, 'utf8');
cv = cv.replace('export const canonTableHtml = (rows: CanonRowInput[], opts: CanonViewOptions): string => {',
  'export const canonTableHtml = (rows: any[], opts: CanonViewOptions): string => {');
writeFileSync(canonP, cv, 'utf8');
wr('lines-ui.ts', ui);
console.log('lines-ui STATUSES import=' + ui.includes("import { STATUSES }"), 'map cast any=' + ui.includes('rows.map((r: any) => r)'));

// lines.ts 'id' friction: canon projection handles any — ensure map type uses any there too
let ln = rd('lines.ts');
ln = ln.replace('strippedRows2 = (rows.rows as Record<string, unknown>[]).map(', 'strippedRows2 = (rows.rows as any[]).map(');
wr('lines.ts', ln);
console.log('all writes done');