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

export function manualLineField(columnId: string, role: string) {
  return role === 'admin' ? byColumn.get(columnId) ?? null : null;
}
