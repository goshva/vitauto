import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const ROOT = resolve(process.cwd(), 'src');
const rd = (f: string) => readFileSync(resolve(ROOT, f), 'utf8');
const wr = (f: string, s: string) => { writeFileSync(resolve(ROOT, f), s, 'utf8'); return s; };

const supplyLines = rd('supply-options.ts').split('\n');
const out: string[] = [];
let stripLineRemoved = false, hideAdded = false, offerMapped = false, stripKeyRenamed = false;
for (let i = 0; i < supplyLines.length; i++) {
  const l = supplyLines[i];
  if (l.includes('const stripPrice = !costVisible(roleOf(c));')) { stripLineRemoved = true; continue; } // bad function-scope guard
  if (!hideAdded && l.includes('return r.rows.map((x) => ({')) { out.push('  const hidePrice = actorRole !== null && !costVisible(actorRole);'); hideAssigned = true; }
  if (l.includes('price: stripPrice ? null : x.price')) { out.push(l.replace('price: stripPrice ? null : x.price', 'price: hidePrice ? null : x.price')); stripKeyRenamed = true; continue; }
  if (!offerMapped && l.includes('const stripPrice2 = !costVisible(roleOf(c));')) { out.push(l); out.push('  const offerRows2a = offer.rows.map((x: any) => ({ ...x, price: stripPrice2 ? null : x.price }));'); offerMapped = true; continue; }
  if (offerMapped && !l.includes('offerRows2a') && l.includes('items: offer.rows')) { out.push(l.replace('items: offer.rows', 'items: offerRows2a').replace('items:offer.rows', 'items: offerRows2a')); continue; }
  out.push(l);
}
wr('supply-options.ts', out.join('\n'));
console.log('supply: stripLineRemoved=' + stripLineRemoved, 'hideAdded=' + hideAssigned, 'stripKeyRenamed=' + stripKeyRenamed, 'offerMapped=' + offerMapped);

const luiLines = rd('lines-ui.ts').split('\n');
let hasStatusImport = false, statusFixed = false, paramFixed = false, hasImportCanon = false;
const luiOut: string[] = [];
for (let i = 0; i < luiLines.length; i++) {
  const l = luiLines[i];
  if (l.includes("import { STATUSES } from './domain/status.ts';")) hasStatusImport = true;
  if (l.includes("import { canonTableHtml } from './views/canon-lines.ts';") && !l.includes('STATUSES')) { luiOut.push(l + "\nimport { STATUSES } from './domain/status.ts';"); continue; }
  if (!statusFixed && l.includes('canonTableHtml(rows.map') ) {
    luiOut.push(l.replace('rows.map((r) => r)', 'rows.map((r: any) => r)')); statusFixed = true; continue;
  }
  if (!paramFixed && l.includes('canonTableHtml(rows.map((r: Record')) {
    // already typed — ensure generic ok: replace with cast-on-call simpler
    luiOut.push(l.replace('rows.map((r: Record<string, unknown>) => r)', 'rows.map((r: any) => r)'));
    paramFixed = true; continue;
  }
  const sAny = l.includes('.map((s)') || (l.includes('.map(s =>') && l.includes('STATUSES'));
  if (!paramFixed && (l.includes('.map((s) =>') || l.includes('.map(s => '))) { luiOut.push(l.replace('.map((s) =>', '.map((s: any) =>').replace('.map(s =>', '.map((s: any) =>')); paramFixed = true; continue; }
  luiOut.push(l);
}
wr('lines-ui.ts', luiOut.join('\n'));
console.log('lui statusImport=' + hasStatusImport, 'cast=' + statusFixed, 'sAnyParam=' + paramFixed, 'canonImport=' + luiOut.some((l) => l.includes("import { canonTableHtml")));