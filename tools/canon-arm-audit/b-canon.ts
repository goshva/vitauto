// SV-01..03, SV-10, SV-11, SV-12: канонический реестр из единственного источника spec/canon/columns.json.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { SPEC, WORK, REP } from './root.ts';

const COLS = JSON.parse(readFileSync(resolve(SPEC, 'columns.json'), 'utf8')).columns as any[];
const OUT = WORK; mkdirSync(OUT, { recursive: true });
const problems: string[] = [];
const rows = COLS.map((c) => ({ canonical_id: c.id, canonical_order: c.order, canonical_title: c.title, canonical_group: c.group, canonical_data_type: c.data_type?.value ?? null, writable: c.writable?.value ?? null, mask_admin: c.role_rules?.admin?.rights_mask ?? null, mask_len: (c.role_rules?.admin?.rights_mask?.length ?? 0), statuses: c.status_rules?.mask_length ?? 15, roles: Object.keys(c.role_rules ?? {}), evidence: `spec/canon/columns.json#/columns/${c.order - 1}` }));
if (COLS.length !== 58) problems.push('SV-01: columns=' + COLS.length);
const ids = rows.map((r) => r.canonical_id);
if (new Set(ids).size !== 58) problems.push('SV-10: uniq=' + new Set(ids).size);
const dups = ids.filter((id, i) => ids.indexOf(id) !== i);
if (dups.length) problems.push('SV-11: dups=' + [...new Set(dups)].join(','));
const orderOk = rows.every((r, i) => r.canonical_order === i + 1);
if (!orderOk) problems.push('SV-03: order not 1..58');
const lost = rows.filter((r) => ids.filter((x) => x === r.canonical_id).length !== 1 || r.canonical_order < 1 || r.canonical_order > 58);
if (lost.length) problems.push('SV-12: lost=' + lost.length);
const roleSet = new Set(rows.flatMap((r) => r.roles));
if (roleSet.size !== 7) problems.push('SV-04(roles): ' + roleSet.size);
const badMasks = rows.filter((r) => r.mask_len !== 15 || !/^[+c.]+$/.test(r.mask_admin ?? ''));
if (badMasks.length) problems.push('SV-04(masks): ' + badMasks.length);
writeFileSync(resolve(OUT, 'b-canon.json'), JSON.stringify({ meta: { phase: 'B', source: 'spec/canon/columns.json' }, rows, problems }, null, 0), 'utf8');
console.log('B rows=' + rows.length + ' uniq=' + new Set(ids).size + ' order=' + orderOk + ' roles=' + roleSet.size + ' bad_masks=' + badMasks.length);
console.log('PROBLEMS=' + (problems.length ? problems.join(' | ') : 'NONE'));
process.exit(problems.length ? 1 : 0);