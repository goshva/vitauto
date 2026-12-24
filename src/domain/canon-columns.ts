// GATE D — канонический реестр колонок: ЕДИНСТВЕННЫЙ источник строк — spec/canon/columns.json (заморожен; 58 строк не копируются вручную).
// Здесь только оверрайды фактов аудита (источник/view/write-op/editor/политика). Заголовки/группы/порядок/dataType — из JSON, дословно.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export type SourceStatus = 'DIRECT' | 'JOIN' | 'DERIVED' | 'AGGREGATE' | 'DOCUMENT' | 'VIRTUAL' | 'NOT_IMPLEMENTED' | 'UNAVAILABLE' | 'UNKNOWN';
export type WriteOp = 'DIRECT_FIELD_EDIT' | 'REFERENCE_SELECTION' | 'DOCUMENT_EDIT' | 'DOCUMENT_REGISTRATION' | 'WORKFLOW_TRANSITION' | 'STOCK_OPERATION' | 'CALCULATED_ONLY' | 'READ_ONLY' | 'UNSUPPORTED' | 'UNKNOWN';
export type EditorKind = 'checkbox' | 'number' | 'text' | 'textarea' | 'date' | 'select' | 'dependent-select' | 'autocomplete' | 'workflow' | 'offer-select' | 'document-action' | 'stock-action' | 'read-only' | 'unavailable' | 'none';
export type ColumnDataType = 'system' | 'selection' | 'boolean' | 'text' | 'date' | 'number' | 'decimal' | 'enum' | 'reference' | 'derived' | 'aggregate' | 'document_link' | 'workflow_action' | 'unknown';

export interface CanonicalColumn {
  readonly id: string; readonly order: number; readonly title: string; readonly group: string;
  readonly dataType: ColumnDataType; readonly canonicalType: string | null;
  readonly source: SourceStatus; readonly viewField: string | null;
  readonly writeOperation: WriteOp; readonly editor: EditorKind;
  readonly writable: boolean | null; readonly adminRightsMask: string | null;
  readonly policyHint: string; readonly evidence: string;
}

type O = Partial<Pick<CanonicalColumn, 'source' | 'viewField' | 'writeOperation' | 'editor' | 'policyHint' | 'evidence'>>;
const OV: Record<string, O> = {
  cell_select: { source: 'DIRECT', viewField: 'marked', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'checkbox', policyHint: 'строка-отметка; gate только UI-toggle' },
  row_number: { source: 'DERIVED', viewField: 'order', writeOperation: 'READ_ONLY', editor: 'read-only', policyHint: 'row_number() OVER (ORDER BY order_date,id) — значение НЕ меняется; список сортируется от большего к меньшему; НЕ line.order' },
  doc_signed_original: { source: 'DIRECT', viewField: 'signedOriginal', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'checkbox', policyHint: 'OD-ARM-02: снимает ТОЛЬКО доп.защиту подписания; gate shipped→closed остаётся' },
  shipment_date: { source: 'DOCUMENT', viewField: 'shipmentDate', writeOperation: 'DOCUMENT_REGISTRATION', editor: 'document-action', policyHint: 'shipment_doc_id→shipment.date' },
  shipment_number: { source: 'DOCUMENT', viewField: 'shipmentNumber', writeOperation: 'DOCUMENT_REGISTRATION', editor: 'document-action' },
  order_date: { source: 'DIRECT', viewField: 'orderDate', writeOperation: 'UNSUPPORTED', editor: 'read-only' },
  order_internal_number: { source: 'DIRECT', viewField: 'internalOrderNumber', writeOperation: 'UNSUPPORTED', editor: 'read-only' },
  order_client_number: { source: 'JOIN', viewField: 'clientOrderNumber', writeOperation: 'DOCUMENT_EDIT', editor: 'text', policyHint: 'line_fact.client_order_number' },
  customer: { source: 'JOIN', viewField: 'customer', writeOperation: 'DOCUMENT_EDIT', editor: 'dependent-select', policyHint: 'заказчик→договор' },
  contract: { source: 'JOIN', viewField: 'contract', writeOperation: 'DOCUMENT_EDIT', editor: 'dependent-select' },
  service_type: { source: 'JOIN', viewField: 'serviceType', writeOperation: 'REFERENCE_SELECTION', editor: 'select' },
  assembly_sent_date: { source: 'DIRECT', viewField: 'assemblySentDate', writeOperation: 'READ_ONLY', editor: 'read-only', policyHint: 'фиксируется при первом переводе строки на комплектацию' },
  urgency_fact: { source: 'DIRECT', viewField: 'urgency', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'text', policyHint: 'метка; не меняет line.order' },
  vehicle_plate_fact: { source: 'JOIN', viewField: 'vehiclePlate', writeOperation: 'DOCUMENT_EDIT', editor: 'read-only', policyHint: 'line_fact.vehicle_plate — ≠ plate(16)' },
  territory_fact: { source: 'DIRECT', viewField: 'territory', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'text' },
  name_fact: { source: 'JOIN', viewField: 'factName', writeOperation: 'DOCUMENT_EDIT', editor: 'text', policyHint: 'OD-ARM-06: отдельно от name(27); без factName??nomenclature' },
  article_fact: { source: 'JOIN', viewField: 'factArticle', writeOperation: 'DOCUMENT_EDIT', editor: 'text', policyHint: 'строка заявки; при выборе авто заполняется из car_attribute' },
  qty_fact: { source: 'JOIN', viewField: 'factQty', writeOperation: 'DOCUMENT_EDIT', editor: 'number', policyHint: 'количество заявки' },
  unit_fact: { source: 'JOIN', viewField: 'factUnit', writeOperation: 'DOCUMENT_EDIT', editor: 'select', policyHint: 'единица заявки' },
  brand_fact: { source: 'JOIN', viewField: 'brand', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'text', policyHint: 'car_attribute brand (по line.car_id, иначе shipment.car_id)' },
  model_fact: { source: 'JOIN', viewField: 'model', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'text', policyHint: 'car_attribute model' },
  aggregate_fact: { source: 'JOIN', viewField: 'aggregate', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'text', policyHint: 'car_attribute aggregate' },
  gosnomer_fact: { source: 'JOIN', viewField: 'plate', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'text', policyHint: 'car_attribute plate (госномер)' },
  grz_fact: { source: 'JOIN', viewField: 'chassis', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'text', policyHint: 'car_attribute chassis' },
  vin_fact: { source: 'JOIN', viewField: 'vin', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'text', policyHint: 'car_attribute vin' },
  engine_fact: { source: 'JOIN', viewField: 'engine', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'text', policyHint: 'car_attribute engine' },
  name: { source: 'DIRECT', viewField: 'nomenclature', writeOperation: 'REFERENCE_SELECTION', editor: 'dependent-select', policyHint: 'OD-ARM-06: номенклатура отдельно от factName' },
  article: { source: 'DIRECT', viewField: 'nomenclatureArticle', writeOperation: 'READ_ONLY', editor: 'read-only' },
  code_aa: { source: 'DIRECT', viewField: 'nomenclatureCode', writeOperation: 'REFERENCE_SELECTION', editor: 'read-only', policyHint: 'код А-А vs код поставщика — владелец' },
  unit: { source: 'JOIN', viewField: 'nomenclatureUnit', writeOperation: 'REFERENCE_SELECTION', editor: 'select' },
  qty: { source: 'DIRECT', viewField: 'quantity', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'number' },
  stock_qty: { source: 'AGGREGATE', viewField: 'stockQty', writeOperation: 'STOCK_OPERATION', editor: 'stock-action', policyHint: 'OD-ARM-07: on_hand, НЕ available' },
  reserve_qty: { source: 'AGGREGATE', viewField: 'reserveQty', writeOperation: 'STOCK_OPERATION', editor: 'stock-action' },
  ordered_in_transit_qty: { source: 'DERIVED', viewField: 'inTransitQty', writeOperation: 'STOCK_OPERATION', editor: 'stock-action', policyHint: 'семантика «в пути/свободное» — отдельно по источникам' },
  batch_fifo: { source: 'JOIN', viewField: 'batch', writeOperation: 'REFERENCE_SELECTION', editor: 'dependent-select' },
  line_status: { source: 'DIRECT', viewField: 'status', writeOperation: 'WORKFLOW_TRANSITION', editor: 'workflow', policyHint: 'только переход, не UPDATE status' },
  stock_cell: { source: 'JOIN', viewField: 'stockCell', writeOperation: 'REFERENCE_SELECTION', editor: 'dependent-select', policyHint: 'склад→зона→ячейка' },
  price: { source: 'DIRECT', viewField: 'costPrice', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'number', policyHint: 'себестоимость: закрыта storekeeper/mechanic (ФТ v2 п.5); OD-ARM-01' },
  sum: { source: 'DERIVED', viewField: 'costSum', writeOperation: 'CALCULATED_ONLY', editor: 'read-only', policyHint: 'qty×cost_price; закрыто как cost' },
  payment_form: { source: 'NOT_IMPLEMENTED', viewField: null, writeOperation: 'UNSUPPORTED', editor: 'unavailable', policyHint: 'этап 3' },
  rrc: { source: 'DIRECT', viewField: 'rrc', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'number', policyHint: 'Цена продажи = РРЦ×коэффициент; если РРЦ не задана — себестоимость×коэффициент' },
  paid_status: {source:'AGGREGATE',viewField:'paidStatus',writeOperation:'READ_ONLY',editor:'read-only',policyHint:'Оплаченные / выставленные счета по связанным заказам. Суммы на позиции не распределяются.'},
  invoice_number: { source: 'NOT_IMPLEMENTED', viewField: null, writeOperation: 'UNSUPPORTED', editor: 'unavailable', policyHint: 'этап 3 (0006:46-52)' },
  invoice_date: { source: 'JOIN', viewField: 'invoiceDate', writeOperation: 'READ_ONLY', editor: 'read-only', policyHint: 'дата последнего входящего счёта связанного заказа поставщику' },
  qty_norm_hours_client: { source: 'DIRECT', viewField: 'normHours', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'number', policyHint: 'OD-ARM-04: услуга sale_sum=norm_hours×price по service_kind.kind (каталог-признак), не название/наличие норм-часов' },
  coefficient: { source: 'DERIVED', viewField: 'coefficient', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'number', policyHint: 'Множитель; база расчёта — РРЦ, если она задана, иначе себестоимость' },
  extra_field_1: { source: 'DIRECT', viewField: 'salePrice', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'number', policyHint: 'Цена продажи рассчитывается от РРЦ или, если её нет, от себестоимости' },
  extra_field_2: { source: 'DERIVED', viewField: 'saleSum', writeOperation: 'CALCULATED_ONLY', editor: 'read-only', policyHint: 'OD-ARM-04: товар qty×price; услуга norm_hours×price' },
  supplier: { source: 'JOIN', viewField: 'supplier', writeOperation: 'DOCUMENT_REGISTRATION', editor: 'dependent-select', policyHint: 'поставщик→предложения/цена/срок' },
  receipt_date: { source: 'JOIN', viewField: 'actualReceiptDate', writeOperation: 'READ_ONLY', editor: 'read-only', policyHint: 'фактическая дата проведённой складской приёмки' },
  upd_date: { source: 'JOIN', viewField: 'actualReceiptDate', writeOperation: 'READ_ONLY', editor: 'read-only', policyHint: 'пока отражает дату проведения связанной приёмки; отдельная дата УПД не хранится' },
  upd_number: { source: 'NOT_IMPLEMENTED', viewField: null, writeOperation: 'UNSUPPORTED', editor: 'unavailable' },
  supplier_ship_territory: { source: 'NOT_IMPLEMENTED', viewField: null, writeOperation: 'UNSUPPORTED', editor: 'unavailable', policyHint: 'этап 3' },
  supplier_order_date: { source: 'JOIN', viewField: 'supplierOrderDate', writeOperation: 'READ_ONLY', editor: 'read-only', policyHint: 'дата связанного заказа поставщику' },
  delivery_term: { source: 'NOT_IMPLEMENTED', viewField: null, writeOperation: 'UNSUPPORTED', editor: 'unavailable', policyHint: 'offer.delivery_days уже в «Поставке»; поле-срок — владелец (этап 3)' },
  comment: { source: 'DIRECT', viewField: 'comment', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'textarea' },
  comment_2: { source: 'DIRECT', viewField: 'comment2', writeOperation: 'DIRECT_FIELD_EDIT', editor: 'textarea' },
  extra_flag: { source: 'DIRECT', viewField: null, writeOperation: 'UNSUPPORTED', editor: 'unavailable', policyHint: 'колонка есть (line.extra_flag), но нет view/API/UI/write пути — SOURCE_NOT_IMPLEMENTED в проекции' },
};

const SPEC = resolve(process.cwd(), 'spec', 'canon', 'columns.json');
const raw: any = (() => { try { return JSON.parse(readFileSync(SPEC, 'utf8')); } catch { return null; } })();
const canonRows: any[] = raw?.columns ?? [];


export const CANON_COLUMNS: CanonicalColumn[] = canonRows.map((c, ci) => {
  const o = OV[c.id] ?? {};
  return {
    id: c.id, order: c.order, title: c.title, group: c.group,
    canonicalType: c.data_type?.value ?? null,
    dataType: (c.data_type?.value === 'checkbox' ? 'boolean' : c.data_type?.value === 'number' ? 'decimal' : c.data_type?.value === 'date' ? 'date' : c.data_type?.value === 'text' ? 'text' : c.data_type?.value === 'select' ? 'reference' : 'unknown') as ColumnDataType,
    source: o.source ?? 'UNKNOWN',
    viewField: o.viewField ?? null,
    writeOperation: o.writeOperation ?? 'UNKNOWN',
    editor: o.editor ?? 'none',
    writable: c.writable?.value ?? null,
    adminRightsMask: c.role_rules?.admin?.rights_mask ?? null,
    policyHint: o.policyHint ?? '',
    evidence: o.evidence ?? `spec/canon/columns.json#/columns/${ci}`,
  };
});
export const CANON_IDS: readonly string[] = CANON_COLUMNS.map((c) => c.id);
export type CanonicalColumnId = string;

export const VERIFY_REGISTRY = (): string[] => {
  const f: string[] = [];
  if (CANON_COLUMNS.length !== 58) f.push('D-58: ' + CANON_COLUMNS.length);
  const ids = CANON_COLUMNS.map((c) => c.id);
  if (new Set(ids).size !== 58) f.push('D-unique');
  if (!CANON_COLUMNS.every((c, i) => c.order === i + 1)) f.push('D-order');
  if (CANON_COLUMNS.some((c) => !c.title || !c.group)) f.push('D-title/group');
  const srcOk = new Set(['DIRECT','JOIN','DERIVED','AGGREGATE','DOCUMENT','VIRTUAL','NOT_IMPLEMENTED','UNAVAILABLE','UNKNOWN']);
  if (CANON_COLUMNS.some((c) => !srcOk.has(c.source))) f.push('D-source enum');
  if (CANON_COLUMNS.some((c) => !c.writeOperation || c.writeOperation === 'UNKNOWN')) f.push('D-writeOp');
  return f;
};
export const canonById = (id: string): CanonicalColumn | undefined => CANON_COLUMNS.find((c) => c.id === id);
