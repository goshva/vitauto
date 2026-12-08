// GATE C.3/I.4 — серверная граница изменения строки: единый механизм (не только HTML-редактор).
// Использует политику cell-policy + факты OD-ARM (подписание не отменяет ACL/авторство/writable/состояние документа/закрытие/переходы/аудит).
import { effectiveCell } from './cell-policy.ts';

export interface PatchGuardContext { role: string; actorId: string | null; columnId: string; status: string; authorId: string | null; signedOriginal: boolean; lineClosed: boolean; documentRegistered: boolean; writable: boolean | null; }
export interface PatchGuardOutcome { allowed: boolean; reason: string; }

const CLOSED_STATUSES = new Set(['closed', 'shipped', 'return']);

// Запрещённые статусы/документы не ослабляются подписанием (OD-ARM-02): проверяем ДО поля.
export const guardLinePatch = (ctx: PatchGuardContext): PatchGuardOutcome => {
  if (ctx.lineClosed || CLOSED_STATUSES.has(ctx.status)) return { allowed: false, reason: 'строка закрыта/отгружена: изменение защищённых полей запрещено (OD-ARM-02; подписание не открывает)' };
  if (ctx.documentRegistered) return { allowed: false, reason: 'реквизиты зарегистрированного документа неизменяемы (OD-ARM-02; подписание не отменяет)' };
  const pol = effectiveCell({ role: ctx.role, actorId: ctx.actorId, columnId: ctx.columnId, status: ctx.status, authorId: ctx.authorId, signedOriginal: ctx.signedOriginal, lineClosed: ctx.lineClosed, documentRegistered: ctx.documentRegistered, operation: 'direct_edit' });
  if (pol.state !== 'VISIBLE_EDITABLE') return { allowed: false, reason: pol.reason };
  if (!ctx.writable) return { allowed: false, reason: 'колонка помечена writable:false в каноне (вычисляемая/служебная)' };
  return { allowed: true, reason: `PATCH /lines/{id} field=${ctx.columnId}; If-Match; audit recordField (src/lines-fields.ts:47-65)` };
};

// Расчётные/складские поля не имеют прямого PATCH-пути (OD-ARM-04/07, I.5): явный отказ серверной границей.
export const DIRECT_FORBIDDEN_FIELDS = new Set(['sum', 'extra_field_2', 'stock_qty', 'reserve_qty', 'ordered_in_transit_qty', 'line_status', 'assembly_sent_date', 'payment_form', 'paid_status', 'invoice_number', 'invoice_date', 'receipt_date', 'upd_date', 'upd_number', 'supplier_ship_territory', 'supplier_order_date', 'delivery_term', 'extra_flag']);

export const guardExplicit = (columnId: string): PatchGuardOutcome =>
  DIRECT_FORBIDDEN_FIELDS.has(columnId) ? { allowed: false, reason: columnId + ': нет прямой операции изменения (расчёт/склад/этап 3); ячейка не редактируется (OD-ARM-04/07, I.5)' } : { allowed: true, reason: 'поле вне явного запрета' };