// GATE E — каноническая проекция строки: 58 ячеек, состояния VALUE/NULL_VALUE/ZERO_VALUE/RESTRICTED_VALUE/SOURCE_NOT_IMPLEMENTED/SOURCE_UNAVAILABLE (OD-ARM-01, E.3).
// ЕДИНСТВЕННЫЙ источник канона — spec/canon/columns.json (через canon-columns). line_view camelCase-ключи + line_fact/каталоги уже в строке view.
// Закрытые значения удаляются СЕРВЕРНОЙ границей (не CSS) и НЕ сохраняются в .row проекции при ограниченном роли (OD-ARM-01: «не передавать исходное значение вместе с признаком RESTRICTED»).
import { CANON_COLUMNS } from './canon-columns.ts';
import type { CanonicalColumn } from './canon-columns.ts';
import { COST_HIDDEN_ROLES } from './od-arm-contract.ts';

export type CellState = 'VALUE' | 'NULL_VALUE' | 'ZERO_VALUE' | 'RESTRICTED_VALUE' | 'SOURCE_NOT_IMPLEMENTED' | 'SOURCE_UNAVAILABLE';
export interface CanonCell { id: string; order: number; title: string; group: string; state: CellState; value: unknown; sourceStatus: string; writeOperation: string; editor: string; policyHint: string; }
export interface CanonLine { id: string; row: Record<string, unknown>; cells: CanonCell[]; }

const NOT_IMPLEMENTED_IDS = new Set(['payment_form','invoice_number','upd_number','supplier_ship_territory','delivery_term','extra_flag']);
const COST_FIELDS = new Set(['cost_price', 'cost_sum', 'sum', 'price', 'total', 'costPrice', 'costSum','paid_status','paidStatus']);

const costVisible = (role: string): boolean => !COST_HIDDEN_ROLES.includes(role as any);

const rr = (c: CanonicalColumn, value: unknown, state: CellState, src: string, wo: string, ed: string): CanonCell =>
  ({ id: c.id, order: c.order, title: c.title, group: c.group, state, value, sourceStatus: src, writeOperation: wo, editor: ed, policyHint: c.policyHint ?? '' });

export const stripRestrictedRow = (row: Record<string, unknown>, role: string): Record<string, unknown> => {
  if (costVisible(role) && ['admin','manager'].includes(role)) return { ...row };
  const out: Record<string, unknown> = { ...row };
  delete out.customerPaid;delete out.supplierPaid;
  if(costVisible(role))return out;
  for (const f of COST_FIELDS) delete out[f];
  if (Array.isArray(out.offers)) {
    out.offers = out.offers.map(({ id, supplier, days }) => ({ id, supplier, days }));
  }
  return out;
};

export const projectCanonLine = (row: Record<string, unknown>, role: string): CanonLine => {
  const safeRow = costVisible(role) ? { ...row } : stripRestrictedRow(row, role);
  const cells = CANON_COLUMNS.map((c) => {
    // E2/E3 (R2-04A): флажок выбора строки — ПЕРСОНАЛЬНЫЙ actorMarked (line_selection
    // действующего лица), а НЕ глобальная бизнес-отметка marked (line_mark). viewField
    // cell_select='marked' описывает канон-колонку, но её значением для чекбокса служит
    // персональный выбор: иначе чекбокс показывал бы состояние, не связанное с toggle.
    const vKey = c.id === 'cell_select'
      ? 'actorMarked'
      : (c.viewField ?? null);
    let v = vKey ? safeRow[vKey] : safeRow[c.id];
    if(c.id==='paid_status' && (safeRow.customerPaid || safeRow.supplierPaid)){
      v=[v,Number(safeRow.customerPaid)>0?'По строке от клиента '+safeRow.customerPaid+' ₽':null,
        Number(safeRow.supplierPaid)>0?'По строке поставщику '+safeRow.supplierPaid+' ₽':null].filter(Boolean).join(' · ');
    }
    let state: CellState; let out: unknown = null;
    if (c.source === 'NOT_IMPLEMENTED' || NOT_IMPLEMENTED_IDS.has(c.id)) {
      const demo = role === 'admin' && row.demoExamples && typeof row.demoExamples === 'object'
        ? (row.demoExamples as Record<string, unknown>)[c.id] : undefined;
      if (typeof demo === 'string') return rr(c, demo, 'VALUE', 'DEMO', 'READ_ONLY', 'read-only');
      state = 'SOURCE_NOT_IMPLEMENTED';
    }
    else if (!costVisible(role) && COST_FIELDS.has(c.id) && (c.viewField ? COST_FIELDS.has(c.viewField) : COST_FIELDS.has(c.id))) { state = 'RESTRICTED_VALUE'; }
    else if (c.viewField && !Object.prototype.hasOwnProperty.call(row, c.viewField) && !Object.prototype.hasOwnProperty.call(row, c.id)) { state = 'NULL_VALUE'; }
    else if (v === undefined || v === null) { state = 'NULL_VALUE'; }
    else if (v === 0 || v === '0' || v === 0n) { state = 'ZERO_VALUE'; out = v; }
    else if (typeof v === 'string' && v.trim() === '') { state = 'NULL_VALUE'; }
    else { state = 'VALUE'; out = v; }
    return rr(c, out, state, c.source, c.writeOperation, c.editor);
  });
  return { id: String(row['id'] ?? ''), row: safeRow, cells };
};

export const projectCanonLines = (rows: Record<string, unknown>[], role: string): CanonLine[] => rows.map((r) => projectCanonLine(r, role));

export const cellHasValue = (line: CanonLine, id: string): boolean => line.cells.find((c) => c.id === id)?.state === 'VALUE';
export const cellState = (line: CanonLine, id: string): CellState | undefined => line.cells.find((c) => c.id === id)?.state;
