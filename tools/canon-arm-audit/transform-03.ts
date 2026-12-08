// 03-admin-effective-acl.json: 870 строк «колонка × статус» для роли admin.
// Источник: _work/e-acl.json (админ-маски из spec/canon/acl-matrix.json, перекрёстно сверены с columns.json — 0 расхождений,
//   статусы из spec/canon/statuses.json) + id→write_op из gen-coverage (c-wo.json). Ничего не вычисляется заново.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { REP, SPEC, WORK } from './root.ts';

const acl = JSON.parse(readFileSync(resolve(WORK, 'e-acl.json'), 'utf8'));
const cols = JSON.parse(readFileSync(resolve(SPEC, 'columns.json'), 'utf8')).columns as any[];
const sts = JSON.parse(readFileSync(resolve(SPEC, 'statuses.json'), 'utf8')).statuses as any[];
const woById = JSON.parse(readFileSync(resolve(WORK, 'c-wo.json'), 'utf8'));
const orderOf = new Map(cols.map((c) => [c.id, c.order]));
const titleOf = new Map(cols.map((c) => [c.id, c.title]));
const stByOrder = new Map(sts.map((s) => [s.order, s.id]));
const WO_LABEL: Record<string, string> = { DIRECT_FIELD_EDIT:'DIRECT_FIELD_EDIT', REFERENCE_SELECTION:'REFERENCE_SELECTION', DOCUMENT_EDIT:'DOCUMENT_EDIT', DOCUMENT_REGISTRATION:'DOCUMENT_REGISTRATION', WORKFLOW_TRANSITION:'WORKFLOW_TRANSITION', STOCK_OPERATION:'STOCK_OPERATION', CALCULATED_ONLY:'CALCULATED_ONLY', READ_ONLY:'READ_ONLY', UNSUPPORTED:'UNSUPPORTED', UNKNOWN:'UNKNOWN' };

const admin = acl.admin as any[];
if (admin.length !== 870) { console.error('03: admin rows=' + admin.length); process.exit(2); }
const rows = admin.map((a: any) => ({
  canonical_id: a.canonical_id, canonical_order: orderOf.get(a.canonical_id) ?? null, canonical_title: titleOf.get(a.canonical_id) ?? null,
  status_id: a.status_id ?? stByOrder.get(a.status_order) ?? null, status_order: a.status_order ?? null, mask_char: a.mask_char,
  matrix_permission: a.matrix_permission, writable: a.writable ?? null, visible: a.visible,
  effective_editability: a.effective_editable ?? a.effective_editability ?? null,
  allowed_operation: WO_LABEL[woById[a.canonical_id] ?? ''] ?? (woById[a.canonical_id] ?? 'UNKNOWN'),
  denial_reason: a.denial_reason ?? null,
  evidence: (a.evidence ?? 'spec/canon/acl-matrix.json#/rows/admin/<col>; spec/canon/columns.json#/columns/<n>/role_rules/admin') + ' | write_op: ' + (woById[a.canonical_id] ?? 'UNKNOWN'),
}));
const uniq = new Set(rows.map((r) => r.canonical_id + '|' + r.status_order));
const problems: string[] = [];
if (uniq.size !== 870) problems.push('SV-06: unique combos=' + uniq.size + ' expected 870');
if (rows.some((r) => !r.canonical_id || !r.status_order)) problems.push('SV-13: empty mandatory fields in 03');
mkdirSync(REP, { recursive: true });
writeFileSync(resolve(REP, '03-admin-effective-acl.json'), JSON.stringify({ meta: { phase: 'E.2', role: 'admin', rows: 870, source: 'spec/canon/acl-matrix.json (406 rows × 15) + columns.json role_rules.admin masks (cross-check mismatch=0, _work/e-acl.json verify)', statuses: 'spec/canon/statuses.json (15: new..closed)' }, rows }, null, 0), 'utf8');
console.log('03 rows=' + rows.length + ' unique=' + uniq.size + ' problems=' + (problems.length ? problems.join(' | ') : 'NONE'));
process.exit(problems.length ? 1 : 0);