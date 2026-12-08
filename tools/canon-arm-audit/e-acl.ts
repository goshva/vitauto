// SV-04..06, SV-13 (ACL), SV-15 (cross-source mask mismatch): один источник — spec/canon/acl-matrix.json
// (строки role×column) + spec/canon/columns.json (role_rules.admin) + spec/canon/statuses.json (статусы 1..15).
// Семантика символов берётся ТОЛЬКО из legend внутри acl-matrix.json meta.symbol_legend (записывается как есть; не доизобретается).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');
const acl = JSON.parse(readFileSync(ROOT + '/spec/canon/acl-matrix.json', 'utf8'));
const cols = JSON.parse(readFileSync(ROOT + '/spec/canon/columns.json', 'utf8')).columns as any[];
const sts = JSON.parse(readFileSync(ROOT + '/spec/canon/statuses.json', 'utf8')).statuses as any[];
const OUT = ROOT + '/reports/canon-arm/_work'; mkdirSync(OUT, { recursive: true });

const problems: string[] = [];
const rows = acl.rows as any[];
if (rows.length !== 406) problems.push(`SV-04: acl rows=${rows.length} expected 406`);
const keyCount: Record<string, number> = {};
rows.forEach((r) => { const k = r.role + '|' + r.column; keyCount[k] = (keyCount[k] || 0) + 1; });
const dups = Object.entries(keyCount).filter(([, v]) => v > 1).length;
if (dups !== 0) problems.push(`SV-11(ACL): duplicate role|column rows=${dups}`);
const badLen = rows.filter((r) => !r.rights_mask || r.rights_mask.length !== 15).length;
const badAlpha = rows.filter((r) => r.rights_mask && /[^+c.]/.test(r.rights_mask)).length;
if (badLen !== 0) problems.push(`SV-05: mask length !=15 rows=${badLen}`);
if (badAlpha !== 0) problems.push(`SV-05: invalid char rows=${badAlpha}`);
const roles = new Set(rows.map((r) => r.role));
const columns = new Set(rows.map((r) => r.column));
if (roles.size !== 7) problems.push(`SV-04(ACL): roles=${roles.size} expected 7`);
if (columns.size !== 58) problems.push(`SV-04(ACL): columns=${columns.size} expected 58`);
const positions = rows.length * 15;
if (positions !== 6090) problems.push(`SV-05: positions=${positions} expected 6090`);

const colById = new Map(cols.map((c) => [c.id, c]));
const adminRows = rows.filter((r) => r.role === 'admin');
if (adminRows.length !== 58) problems.push(`SV-04(ACL): admin rows=${adminRows.length} expected 58`);
// cross-source: acl-matrix admin mask vs columns.json role_rules.admin rights_mask
let crossMismatch = 0;
adminRows.forEach((r) => { if ((colById.get(r.column)?.role_rules?.admin?.rights_mask ?? '') !== r.rights_mask) crossMismatch++; });
if (crossMismatch !== 0) problems.push(`SV-15: admin mask cross-source mismatches=${crossMismatch}`);

const stByOrder = new Map(sts.map((s) => [s.order, s.id]));
if (sts.length !== 15) problems.push(`SV-04(ACL): statuses=${sts.length} expected 15`);
const legend = (acl.meta && acl.meta.symbol_legend) || {};
const legendVerbatim = JSON.stringify(legend);

// 870 admin positions
const admin: any[] = [];
adminRows.forEach((r) => {
  const order = colById.get(r.column)?.order ?? null;
  for (let i = 0; i < 15; i++) {
    const ch = r.rights_mask[i];
    const visible = ch !== '.';
    admin.push({
      canonical_id: r.column, canonical_order: order, status_order: i + 1,
      status_id: stByOrder.get(i + 1) ?? null, mask_char: ch,
      matrix_permission: ch === '+' ? 'право изменить колонку в этом статусе (легенда acl-matrix.json meta.symbol_legend "+")'
        : ch === 'c' ? 'только автор строки (creator, бит 128) в этом статусе (легенда "c")'
        : ch === '.' ? 'нет права в этом статусе (запрет) (легенда ".")' : 'UNKNOWN',
      writable: colById.get(r.column)?.writable?.value ?? null,
      visible,
      effective_editability: ch === '+' ? 'VISIBLE_EDITABLE' : ch === 'c' ? 'VISIBLE_RESTRICTED' : ch === '.' ? 'HIDDEN' : 'UNKNOWN',
      allowed_operation: null, denial_reason: ch === '.' ? 'матричный запрет в этом статусе' : null,
      evidence: `spec/canon/acl-matrix.json#/rows/${r.role}/${r.column}` + (visible ? '' : ''),
    });
  }
});
if (admin.length !== 870) problems.push(`SV-06: admin positions=${admin.length} expected 870`);

// role map E.5 (evidence статична, не доказывается здесь)
const roleMap = [
  { canon_role: 'manager', runtime_role: 'manager', in_runtime_type: true, in_db_seed: true, note: 'src/domain/roles.ts:8; db/seed/templates/users.sql:11' },
  { canon_role: 'storekeeper', runtime_role: 'storekeeper', in_runtime_type: true, in_db_seed: true, note: 'src/domain/roles.ts:8; users.sql:13 (store)' },
  { canon_role: 'chief_mechanic', runtime_role: 'mechanic', in_runtime_type: true, in_db_seed: false, note: 'отдельные id: mechanic(механик) ≠ chief_mechanic — НЕ отождествлять (task E.5)' },
  { canon_role: 'admin', runtime_role: 'admin', in_runtime_type: true, in_db_seed: true, note: 'src/domain/roles.ts:8; users.sql:10' },
  { canon_role: 'supplier', runtime_role: null, in_runtime_type: false, in_db_seed: false, note: 'нет в runtime 5 ролях' },
  { canon_role: 'client', runtime_role: null, in_runtime_type: false, in_db_seed: false, note: 'нет в runtime 5 ролях; municipality не объявлять эквивалентом' },
  { canon_role: 'supply', runtime_role: null, in_runtime_type: false, in_db_seed: false, note: 'нет в runtime 5 ролях' },
  { canon_role: null, runtime_role: 'municipality', in_runtime_type: true, in_db_seed: false, note: 'runtime-only (src/domain/roles.ts:24), нет в каноне 7' },
];

const out = { meta: { phase: 'E', sources: ['spec/canon/acl-matrix.json', 'spec/canon/columns.json', 'spec/canon/statuses.json'] },
  verify: { acl_rows: rows.length, positions, admin_positions: admin.length, dup_keys: dups, bad_mask_len: badLen, bad_chars: badAlpha,
    roles: roles.size, columns: columns.size, statuses: sts.length, cross_source_admin_mask_mismatches: crossMismatch, legend_keys: Object.keys(legend) },
  problems, legend_verbatim: legendVerbatim.slice(0, 1200), role_map: roleMap, admin };
writeFileSync(OUT + '/e-acl.json', JSON.stringify(out, null, 0), 'utf8');
writeFileSync(ROOT + '/reports/canon-arm/03-admin-effective-acl.json', JSON.stringify(admin, null, 0), 'utf8');
console.log('ACL rows=' + rows.length + ' pos=' + positions + ' admin=' + admin.length + ' dups=' + dups + ' badlen=' + badLen + ' badalpha=' + badAlpha + ' crossMismatch=' + crossMismatch + ' statuses=' + sts.length + ' roles=' + roles.size);
console.log('PROBLEMS=' + (problems.length ? problems.join(' | ') : 'NONE'));
process.exit(problems.length ? 1 : 0);