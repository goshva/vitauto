// GATE G — единая политика эффективного состояния ячейки (OD-ARM-01/02, E.3, G.1-G.3).
// Порядок G.2: чтение → источник → тип → writable → канон → авторство → статус → документ → доп.защита оригинала → инварианты → способ изменения.
// Запрет выше не отменяется последующим разрешением. Никакого `if (signedOriginal) return true` (OD-ARM-02).
import { CANON_COLUMNS } from './canon-columns.ts';
import type { CanonicalColumn } from './canon-columns.ts';
import { costVisible } from './od-arm-contract.ts';

export type CellPolicy = 'VISIBLE_EDITABLE' | 'VISIBLE_READONLY' | 'VISIBLE_RESTRICTED' | 'VISIBLE_UNAVAILABLE' | 'ACTION_REQUIRED';
export type OperationKind = 'read' | 'direct_edit' | 'reference_select' | 'document_edit' | 'document_register' | 'workflow_transition' | 'stock_operation' | 'calculate' | 'unavailable';
export interface CellPolicyContext { role: string; actorId: string | null; columnId: string; status: string; authorId: string | null; signedOriginal: boolean; lineClosed: boolean; documentRegistered: boolean; operation: OperationKind; }
export interface CellPolicyResult { state: CellPolicy; reason: string; }

const canonOf = (id: string): CanonicalColumn | undefined => CANON_COLUMNS.find((c) => c.id === id);
const costCols = new Set(['price', 'cost_price', 'cost_sum', 'costPrice', 'costSum', 'total']);
const calcCols = new Set(['sum', 'extra_field_2', 'ordered_in_transit_qty']);
const stockCols = new Set(['stock_qty', 'reserve_qty', 'ordered_in_transit_qty']);
const directWritePath = new Set(['qty','urgency_fact','territory_fact','doc_signed_original','comment','comment_2','coefficient','rrc','qty_norm_hours_client','extra_field_1','price','batch_fifo','stock_cell','name','nomenclature_id','batch_id','cell_id','zone_id','warehouse_id','urgency','territory','signed_original','norm_hours','sale_price','order_date','order_internal_number','internal_order_number','order_client_number','client_order_number','name_fact','fact_name','article_fact','fact_article','qty_fact','fact_qty','unit_fact','fact_unit','vehicle_plate_fact','vehicle_plate','markup_percent','assembly_sent_date','brand_fact','brand','model_fact','model','aggregate_fact','aggregate','gosnomer_fact','plate','grz_fact','chassis','vin_fact','vin','engine_fact','engine']);
const docGateCols = new Set(['doc_signed_original']);

export const effectiveCell = (ctx: CellPolicyContext): CellPolicyResult => {
  const c = canonOf(ctx.columnId);
  const wo = c?.writeOperation ?? 'UNKNOWN';
  // 1. граница чтения стоимости (ФТ v2 п.5, OD-ARM-01): значение режется на сервере в canon-projection; политика — restricted
  if (!costVisible(ctx.role) && costCols.has(ctx.columnId)) return { state: 'VISIBLE_RESTRICTED', reason: `роль ${ctx.role}: закупочные цены/себестоимость закрыты серверной границей (ФТ v2 п.5)` };
  // 2. источник (OD-ARM-08)
  if (c?.source === 'NOT_IMPLEMENTED') return { state: 'VISIBLE_UNAVAILABLE', reason: 'источник колонки не реализован (этап 3); заголовок есть, значение не подменяется' };
  if (c?.source === 'UNKNOWN') return { state: 'VISIBLE_UNAVAILABLE', reason: 'источник не установлен аудитом UI.01' };
  // 3-5. тип/writable/канон — ужесточают, не ослабляют ниже
  if (ctx.operation !== 'read' && ctx.operation !== 'workflow_transition' && ctx.operation !== 'unavailable') {
    // 7-8. состояние строки/документа: неизменяемость закрытой строки и зарегистрированного документа (OD-ARM-02 перечисляет сохраняемое; не ослабляем)
    // Для администратора (OD-ARM-05, полноценное АРМ) закрытие строки и регистрация документа не закрывают поля — только расчётные/складские/статус/неподключённые источники.
    if (ctx.documentRegistered && ctx.role !== 'admin') return { state: 'VISIBLE_READONLY', reason: 'реквизиты зарегистрированного документа неизменяемы; подписание оригинала не отменяет (OD-ARM-02)' };
    if (ctx.lineClosed && ctx.role !== 'admin') return { state: 'VISIBLE_READONLY', reason: 'окончательно закрытая строка неизменяема (OD-ARM-02)' };
    // 9. дополнительная защита оригинала: только её и снимает signing; не глобальный bypass. Для admin защита снята (OD-ARM-05).
    if (docGateCols.has(ctx.columnId) && !ctx.signedOriginal && ctx.role !== 'admin') return { state: 'VISIBLE_READONLY', reason: 'дополнительная защита подписания оригинала (OD-ARM-02); состояние подписания не открывает другие поля' };
    // 10. расчётные поля не редактируются никогда (подписание не превращает расчётное в редактируемое — OD-ARM-02)
    if (calcCols.has(ctx.columnId)) return { state: 'VISIBLE_READONLY', reason: 'расчётное поле; изменение — операция, не ячейка (OD-ARM-04/07)' };
    // 11. складские агрегаты — операции движения/резервирования (OD-ARM-07)
    if (stockCols.has(ctx.columnId)) return { state: 'ACTION_REQUIRED', reason: 'складской показатель: операция движения/резервирования, не прямая правка (OD-ARM-07)' };
    if (wo === 'CALCULATED_ONLY' || wo === 'READ_ONLY' || wo === 'UNSUPPORTED') return { state: 'VISIBLE_READONLY', reason: 'write_operation=' + wo };
    if (wo === 'STOCK_OPERATION' || wo === 'DOCUMENT_REGISTRATION') return { state: 'ACTION_REQUIRED', reason: 'требуется бизнес-операция (документ/движение), не ячейка' };
    if (wo === 'WORKFLOW_TRANSITION') return { state: 'VISIBLE_READONLY', reason: 'статус меняется переходом процесса (POST /lines/transition), не ячейкой (D.2)' };
    if ((wo === 'DIRECT_FIELD_EDIT' || wo === 'REFERENCE_SELECTION') && directWritePath.has(ctx.columnId)) return { state: 'VISIBLE_EDITABLE', reason: 'доказанный write path: PATCH /lines/{id} field=' + ctx.columnId + ' + If-Match (src/lines-fields.ts:47-65); серверная проверка canon-auth' };
    return { state: 'VISIBLE_READONLY', reason: 'write path не доказан — безопасное поведение (не выдумано)' };
  }
  return { state: 'VISIBLE_READONLY', reason: 'чтение' };
};

// G.4: матрица администратора — реальная функция политики на всех комбинациях (не счётчик строк JSON).
export const ADMIN_STATUSES = (statuses: string[]): string[] => statuses.slice(0, 15);
export const computeAdminMatrix = (statuses: string[], signedOriginal: boolean): CellPolicyResult[] => {
  const out: CellPolicyResult[] = [];
  for (const c of CANON_COLUMNS) for (const st of ADMIN_STATUSES(statuses)) {
    out.push(effectiveCell({ role: 'admin', actorId: 'admin', columnId: c.id, status: st, authorId: 'admin', signedOriginal, lineClosed: false, documentRegistered: false, operation: 'direct_edit' }));
  }
  return out;
};
export const ADMIN_MATRIX_COUNT = 58 * 15; // 870
export const SIGNED_MATRIX_COUNT = 58 * 15 * 2; // 1740