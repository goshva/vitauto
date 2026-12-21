/** Только исходные данные конкретной строки. Справочники, документы и движения меняются отдельно. */
const lineFields = {
  qty:'quantity', price:'cost_price', extra_field_1:'sale_price', rrc:'rrc', coefficient:'coefficient',
  qty_norm_hours_client:'norm_hours', comment:'comment', comment_2:'comment2', urgency_fact:'urgency',
  territory_fact:'territory', doc_signed_original:'signed_original',
  order_date:'order_date', order_internal_number:'internal_order_number',
};
const factFields = {
  order_client_number:'client_order_number', name_fact:'fact_name', article_fact:'fact_article',
  qty_fact:'fact_qty', unit_fact:'fact_unit', vehicle_plate_fact:'vehicle_plate',
};
const byColumn = new Map(Object.entries({...lineFields, ...factFields}));
export const sourceFields = new Set(byColumn.values());
export const requestFields = new Set(Object.values(factFields));

export function manualLineField(columnId: string, role: string, step?: number) {
  if (columnId==='markup_percent' && (role==='admin'||role==='manager')) return 'markup_percent';
  const field = byColumn.get(columnId) ?? null;
  if (role === 'admin') return field;
  // На принятии заявки (шаги N1/M1, process_step ≤ 2) менеджер заполняет данные заявки:
  // фактические поля (ФАКТ) и реквизиты заказа, которые вне принятия заявки правит только администратор.
  const intake = step != null && step <= 2;
  if (role === 'manager' && field) {
    if (field === 'cost_price') return null;
    if (intake && (requestFields.has(field) || field === 'internal_order_number' || field === 'order_date')) return field;
    if (requestFields.has(field) || field === 'internal_order_number' || field === 'order_date') return null;
    return field;
  }
  return null;
}
