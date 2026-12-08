// Фазы B+C+D+F+G → 02-column-coverage.json + .csv (58 строк; ключи — ровно J.2).
// Канон — ЕДИНСТВЕННЫЙ источник имён/групп/порядка/масок: spec/canon/columns.json.
// Факты аудита — компактный реестр C (ниже; file:line / SQL:/HTTP: доказательства); недоказанное = null/UNKNOWN.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { REP, SPEC, WORK } from './root.ts';

const cols = JSON.parse(readFileSync(resolve(SPEC, 'columns.json'), 'utf8')).columns as any[];
type F = { st?: string; db?: string; vw?: string; r?: string; rf?: string; w?: string; wf?: string; wo?: string; g?: string; uis?: string; uiel?: string; ed?: string; mg?: string; cat?: string; calc?: string; ev?: string[] };
const C: Record<string, F> = {
  cell_select: { st:'DIRECT', db:'line_mark.marked', vw:'marked', r:'GET /lines', rf:'marked', w:'POST /ui/lines/{id}/toggle', wf:'marked', wo:'DIRECT_FIELD_EDIT', uis:'IMPLEMENTED', uiel:'lines-table th.Отметка; row input[data-testid=mark-{id}]', ed:'checkbox', ev:['src/views/lines.ts:99-104','src/lines-ui.ts:126-139','db/migrations/0006_line_view.sql:67'] },
  row_number: { st:'DERIVED', db:'line.order (данные) + view order = row_number() OVER (ORDER BY l.order_date,l.id)', vw:'order', r:'GET /lines', rf:'order', wo:'READ_ONLY', uis:'IMPLEMENTED', uiel:'lines-table th.№ c-num', ed:'none', ev:['src/views/lines.ts:105','db/migrations/0006_line_view.sql:68'] },
  doc_signed_original: { st:'DIRECT', db:'line.signed_original', vw:'signedOriginal', r:'GET /lines', rf:'signedOriginal', w:'PATCH /lines/{id}', wf:'signed_original', wo:'DIRECT_FIELD_EDIT', g:'deniedColumn(role,field)+If-Match+not deleted', uis:'NO_UI', ed:'checkbox(canon)', ev:['src/lines-fields.ts:60','db/migrations/0006_line_view.sql:71','SQL:information_schema line.signed_original boolean YES'] },
  shipment_date: { st:'DOCUMENT', db:'shipment.date [line.shipment_doc_id→shipment]', vw:'shipmentDate', r:'GET /lines', rf:'shipmentDate', wo:'DOCUMENT_REGISTRATION', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:72,143','SQL:shipment.date timestamp without tz YES'] },
  shipment_number: { st:'DOCUMENT', db:'shipment.number', vw:'shipmentNumber', r:'GET /lines', rf:'shipmentNumber', wo:'DOCUMENT_REGISTRATION', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:73,143','SQL:shipment.number text'] },
  order_date: { st:'DIRECT', db:'line.order_date', vw:'orderDate', r:'GET /lines', rf:'orderDate', wo:'UNSUPPORTED', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:74','src/lines-fields.ts:47-65 order_date отсутствует в EDITABLE'] },
  order_internal_number: { st:'DIRECT', db:'line.internal_order_number', vw:'internalOrderNumber', r:'GET /lines', rf:'internalOrderNumber', wo:'UNSUPPORTED', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:75'] },
  order_client_number: { st:'JOIN', db:'line_fact.client_order_number [line.id→line_fact.id]', vw:'clientOrderNumber', r:'GET /lines', rf:'clientOrderNumber', wo:'DOCUMENT_EDIT', uis:'IMPLEMENTED', uiel:'lines-table th.Заказ клиента c-code data-testid=client-number-{id}', ed:'text(canon)', ev:['db/migrations/0006_line_view.sql:76,141','src/views/lines.ts:108'] },
  customer: { st:'JOIN', db:'counterparty.name [line.customer_id→counterparty]', vw:'customer', r:'GET /lines', rf:'customer', wo:'DOCUMENT_EDIT', uis:'IMPLEMENTED', uiel:'lines-table th.Заказчик data-filter=customer', ed:'select(canon)', ev:['db/migrations/0006_line_view.sql:79,146','src/views/lines.ts:115'] },
  contract: { st:'JOIN', db:'contract.name [line.contract_id→contract]', vw:'contract', r:'GET /lines', rf:'contract', wo:'DOCUMENT_EDIT', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:80,148'] },
  service_type: { st:'JOIN', db:'service_kind.name [line.service_type_id→service_kind]', vw:'serviceType', r:'GET /lines', rf:'serviceType', wo:'REFERENCE_SELECTION', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:81,149','src/lines-fields.ts: нет service_type_id в EDITABLE'] },
  assembly_sent_date: { st:'MISSING', ev:['db/migrations/0006_line_view.sql:46-52 («11 из 58 НЕ отдаются»: assembly_sent_date … этап 3)','grep: столбцов *assembly* нет ни в одной таблице (information_schema 2026-12-08)'] },
  brand_fact: { st:'JOIN', db:'car_attribute.value_value(attr_kind=brand,car_id=shipment.car_id)', vw:'brand', r:'GET /lines', rf:'brand', wo:'UNSUPPORTED', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:122-123','SQL:car_attribute.attr_kind/value_value'] },
  model_fact: { st:'JOIN', db:'car_attribute(attr_kind=model)', vw:'model', r:'GET /lines', rf:'model', wo:'UNSUPPORTED', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:124-125'] },
  aggregate_fact: { st:'JOIN', db:'car_attribute(attr_kind=aggregate)', vw:'aggregate', r:'GET /lines', rf:'aggregate', wo:'UNSUPPORTED', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:126-127'] },
  gosnomer_fact: { st:'JOIN', db:'car_attribute(attr_kind=plate)', vw:'plate', r:'GET /lines', rf:'plate', wo:'UNSUPPORTED', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:128-129','канон 16 «Госномер»≡plate, НЕ vehiclePlate — разные сущности'] },
  grz_fact: { st:'JOIN', db:'car_attribute(attr_kind=chassis)', vw:'chassis', r:'GET /lines', rf:'chassis', wo:'UNSUPPORTED', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:130-131','канон 17 «№ Шасси»≡chassis'] },
  vin_fact: { st:'JOIN', db:'car_attribute(attr_kind=vin)', vw:'vin', r:'GET /lines', rf:'vin', wo:'UNSUPPORTED', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:132-133'] },
  engine_fact: { st:'JOIN', db:'car_attribute(attr_kind=engine)', vw:'engine', r:'GET /lines', rf:'engine', wo:'UNSUPPORTED', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:134-135'] },
  urgency_fact: { st:'DIRECT', db:'line.urgency', vw:'urgency', r:'GET /lines', rf:'urgency', w:'PATCH /lines/{id}', wf:'urgency', wo:'DIRECT_FIELD_EDIT', g:'deniedColumn+If-Match', uis:'IMPLEMENTED', uiel:'lines-table th.Срочно c-flag data-testid=urgency-{id}; row-urgent — только метка', ed:'text(canon)', ev:['src/lines-fields.ts:58','src/views/lines.ts:94-97 (не меняет line.order)','db/migrations/0006_line_view.sql:90'] },
  vehicle_plate_fact: { st:'JOIN', db:'line_fact.vehicle_plate', vw:'vehiclePlate', r:'GET /lines', rf:'vehiclePlate', wo:'DOCUMENT_EDIT', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:89','отличен от plate(16) — две разные сущности, не объединять'] },
  territory_fact: { st:'DIRECT', db:'line.territory', vw:'territory', r:'GET /lines', rf:'territory', w:'PATCH /lines/{id}', wf:'territory', wo:'DIRECT_FIELD_EDIT', g:'deniedColumn+If-Match', uis:'NO_UI', ed:'text(canon)', ev:['src/lines-fields.ts:59','db/migrations/0006_line_view.sql:91'] },
  name_fact: { st:'JOIN', db:'line_fact.fact_name', vw:'factName', r:'GET /lines', rf:'factName', wo:'DOCUMENT_EDIT', uis:'IMPLEMENTED', uiel:'lines-table th.Наименование (показывается при NULL nomenclature)', mg:'name(27): factName ?? nomenclature — СЛИЯНИЕ разных сущностей (исходные данные заказчика ≠ опознанная номенклатура)', ed:'none', ev:['db/migrations/0006_line_view.sql:85,141','src/views/lines.ts:109'] },
  article_fact: { st:'JOIN', db:'line_fact.fact_article', vw:'factArticle', r:'GET /lines', rf:'factArticle', wo:'DOCUMENT_EDIT', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:86,141','UI «Артикул»=nomenclatureArticle(28), не factArticle'] },
  qty_fact: { st:'JOIN', db:'line_fact.fact_qty', vw:'factQty', r:'GET /lines', rf:'factQty', wo:'DOCUMENT_EDIT', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:87,141'] },
  unit_fact: { st:'JOIN', db:'line_fact.fact_unit', vw:'factUnit', r:'GET /lines', rf:'factUnit', wo:'DOCUMENT_EDIT', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:88,141'] },
  name: { st:'DIRECT', db:'nomenclature.name [line.nomenclature_id→nomenclature]', vw:'nomenclature', r:'GET /lines', rf:'nomenclature', w:'PATCH /lines/{id}', wf:'nomenclature_id', wo:'REFERENCE_SELECTION', g:'deniedColumn+If-Match', uis:'IMPLEMENTED', uiel:'lines-table th.Наименование (сливается с factName)', mg:'name_fact(23)', ed:'select(canon)', ev:['db/migrations/0006_line_view.sql:94,144','src/lines-fields.ts:61'] },
  article: { st:'DIRECT', db:'nomenclature.article', vw:'nomenclatureArticle', r:'GET /lines', rf:'nomenclatureArticle', wo:'READ_ONLY', uis:'IMPLEMENTED', uiel:'lines-table th.Артикул c-code', ed:'none', ev:['db/migrations/0006_line_view.sql:95,144','src/views/lines.ts:110','canon writable:false'] },
  code_aa: { st:'DIRECT', db:'nomenclature.code', vw:'nomenclatureCode', r:'GET /lines', rf:'nomenclatureCode', wo:'REFERENCE_SELECTION', uis:'NO_UI', cat:'nomenclature (конфликт кандидатов: nomenclature.code vs nomenclature.ext_code — владелец)', ev:['db/migrations/0006_line_view.sql:96','SQL:nomenclature.code text, nomenclature.ext_code text'] },
  unit: { st:'JOIN', db:'unit.name [nomenclature.unit_id→unit]', vw:'nomenclatureUnit', r:'GET /lines', rf:'nomenclatureUnit', wo:'REFERENCE_SELECTION', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:97,145','SQL:unit.name text'] },
  qty: { st:'DIRECT', db:'line.quantity', vw:'quantity', r:'GET /lines', rf:'quantity', w:'PATCH /lines/{id}', wf:'quantity', wo:'DIRECT_FIELD_EDIT', g:'deniedColumn+If-Match', uis:'IMPLEMENTED', uiel:'lines-table th.Кол-во c-num', ed:'number', ev:['src/lines-fields.ts:48','src/views/lines.ts:112','db/migrations/0006_line_view.sql:100'] },
  stock_qty: { st:'AGGREGATE', db:'stock_balance.on_hand [0006:152-155]', vw:'stockQty', r:'GET /lines', rf:'stockQty', wo:'STOCK_OPERATION', uis:'IMPLEMENTED', uiel:'lines-table th.Остаток c-num data-testid=stock-{id}', ed:'none', ev:['db/migrations/0006_line_view.sql:101,152-155','SQL:stock_balance(on_hand,reserved); on_hand=receipt+return−expense−write_off (0006:21-24) — stock_qty есть on_hand, НЕ available'] },
  reserve_qty: { st:'AGGREGATE', db:'stock_balance.reserved', vw:'reserveQty', r:'GET /lines', rf:'reserveQty', wo:'STOCK_OPERATION', uis:'IMPLEMENTED', uiel:'lines-table th.Резерв c-num', ed:'none', ev:['db/migrations/0006_line_view.sql:102','reserved=reserve−unreserve (0006:25-28)','src/reserve.ts:13 available=on_hand−reserved'] },
  ordered_in_transit_qty: { st:'DERIVED', db:'line (подзапрос sum(l2.quantity) WHERE l2.status=\'in_transit\')', vw:'inTransitQty', r:'GET /lines', rf:'inTransitQty', wo:'STOCK_OPERATION', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:103-106'] },
  batch_fifo: { st:'JOIN', db:'batch.name [line.batch_id→batch]', vw:'batch', r:'GET /lines', rf:'batch', w:'PATCH /lines/{id}', wf:'batch_id', wo:'REFERENCE_SELECTION', g:'deniedColumn+If-Match', uis:'NO_UI', ed:'select(canon)', ev:['db/migrations/0006_line_view.sql:107,150','src/lines-fields.ts:62','SQL:batch.batch_no/name/supplier_id'] },
  line_status: { st:'DIRECT', db:'line.status', vw:'status', r:'GET /lines', rf:'status', w:'POST /lines/transition /lines/step', wf:'to', wo:'WORKFLOW_TRANSITION', g:'line.transition: manager,storekeeper,admin (src/domain/access.ts:106); авторство/документ: src/lines-transitions.ts:87-96', uis:'IMPLEMENTED', uiel:'lines-table th.Статус span.s-{status} data-testid=status-{id}', ed:'select(workflow)', ev:['src/views/lines.ts:106','src/lines-ui.ts:183-197 делегирует в API','db/migrations/0006_line_view.sql:108'] },
  stock_cell: { st:'JOIN', db:'storage_cell.code [line.cell_id→storage_cell]', vw:'stockCell', r:'GET /lines', rf:'stockCell', w:'PATCH /lines/{id}', wf:'cell_id', wo:'REFERENCE_SELECTION', g:'deniedColumn+If-Match', uis:'NO_UI', ed:'select(canon)', ev:['db/migrations/0006_line_view.sql:109,151','src/lines-fields.ts:63','SQL:storage_cell.code/warehouse_id/zone_id'] },
  price: { st:'DIRECT', db:'line.cost_price', vw:'costPrice', r:'GET /lines', rf:'costPrice', w:'PATCH /lines/{id}', wf:'cost_price', wo:'DIRECT_FIELD_EDIT', g:'deniedColumn(storekeeper/mechanic: src/domain/columns.ts:25)', uis:'NO_UI', ed:'number', ev:['src/lines-fields.ts:53','db/migrations/0006_line_view.sql:112','UI «Цена»=salePrice(47), не costPrice — конфликт наименования/семантики'] },
  sum: { st:'DERIVED', db:'line_totals.cost_sum=coalesce(l.quantity,0)*coalesce(l.cost_price,0)', vw:'costSum', r:'GET /lines', rf:'costSum', wo:'CALCULATED_ONLY', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:113','db/migrations/0006_line_view.sql:38-39 line_totals(sale_sum/cost_sum)','UI «Сумма»=saleSum(48)'] },
  payment_form: { st:'MISSING', ev:['db/migrations/0006_line_view.sql:46-52 «payment_form» в списке 11 НЕ отдаваемых','SQL:payment_form(id,code,name) существует; FK из line/customer_order отсутствует (information_schema 2026-12-08)'] },
  rrc: { st:'DIRECT', db:'line.rrc', vw:'rrc', r:'GET /lines', rf:'rrc', w:'PATCH /lines/{id}', wf:'rrc', wo:'DIRECT_FIELD_EDIT', g:'deniedColumn+If-Match', uis:'NO_UI', ed:'number', ev:['src/lines-fields.ts:54','db/migrations/0006_line_view.sql:114'] },
  paid_status: { st:'CONFLICT', ev:['db/migrations/0006_line_view.sql:46-52 «paid» в списке 11','SQL:invoice.paid_at существует; line→invoice FK нет; правило оплаты где вычисляется — не найдено (UNKNOWN)'] },
  invoice_number: { st:'MISSING', ev:['db/migrations/0006_line_view.sql:46-52 «invoice_number» в списке 11','SQL:invoice.number text'] },
  invoice_date: { st:'MISSING', ev:['db/migrations/0006_line_view.sql:46-52 «invoice_date» в списке 11','SQL:invoice.date timestamp'] },
  qty_norm_hours_client: { st:'DIRECT', db:'line.norm_hours', vw:'normHours', r:'GET /lines', rf:'normHours', w:'PATCH /lines/{id}', wf:'norm_hours', wo:'DIRECT_FIELD_EDIT', g:'deniedColumn+If-Match', uis:'NO_UI', ed:'number', calc:'услуги: total=norm_hours*coalesce(sale_price,0) (src/work-orders-flow.ts:142-143; src/work-orders-parts.ts:125-126); товар: line_totals.sale_sum=quantity*sale_price — два контекста (конфликт G.4)', ev:['src/lines-fields.ts:55','db/migrations/0006_line_view.sql:115'] },
  coefficient: { st:'DERIVED', db:'line.coefficient (хранимо); view: CASE WHEN coalesce(l.cost_price,0)=0 THEN NULL ELSE round(l.sale_price/l.cost_price,3) END', vw:'coefficient', r:'GET /lines', rf:'coefficient', w:'PATCH /lines/{id}', wf:'coefficient', wo:'DIRECT_FIELD_EDIT', g:'deniedColumn+If-Match', uis:'NO_UI', ed:'number', calc:'запись: sale_price=round(cost_price*coefficient,2) (src/lines-fields.ts:137); ручная цена → coefficient=null «расчётный» (src/lines-fields.ts:162-181). Примеры канона 2048×1.15=2355.20 и 4800×1.15=5520 совпадают арифметически с базой cost_price×k, но канон помечает базу «РРЦ»; совпадение значений ≠ правило — конфликт G.4-1', ev:['src/lines-fields.ts:131-160','db/migrations/0006_line_view.sql:116-117'] },
  extra_field_1: { st:'DIRECT', db:'line.sale_price', vw:'salePrice', r:'GET /lines', rf:'salePrice', w:'PATCH /lines/{id}', wf:'sale_price', wo:'DIRECT_FIELD_EDIT', g:'deniedColumn+If-Match; salePrice НЕ скрыт: src/domain/columns.ts:29-36 «Цена ПРОДАЖИ не закрыта»', uis:'IMPLEMENTED', uiel:'lines-table th.Цена c-num', ed:'number', ev:['src/views/lines.ts:116-117 (showPrices=isHidden(role,\'salePrice\') — в HIDDEN нет: гейт никогда не срабатывает)','src/lines-fields.ts:162-181','db/migrations/0006_line_view.sql:118'] },
  extra_field_2: { st:'DERIVED', db:'view saleSum=coalesce(l.quantity,0)*coalesce(l.sale_price,0); line_totals.sale_sum=quantity*sale_price', vw:'saleSum', r:'GET /lines', rf:'saleSum', wo:'CALCULATED_ONLY', uis:'IMPLEMENTED', uiel:'lines-table th.Сумма c-num', ed:'none', ev:['db/migrations/0006_line_view.sql:119','db/migrations/0006_line_view.sql:38','src/views/lines.ts:116-117'] },
  supplier: { st:'JOIN', db:'counterparty.name [line.supplier_id→counterparty]', vw:'supplier', r:'GET /lines', rf:'supplier', wo:'DOCUMENT_REGISTRATION', uis:'NO_UI', ev:['db/migrations/0006_line_view.sql:82,147'] },
  receipt_date: { st:'MISSING', ev:['db/migrations/0006_line_view.sql:46-52 «receipt_date» в списке 11','SQL:receipt.date существует; line.receipt_id FK есть — цепочка есть, в view не отдана (этап 3)'] },
  upd_date: { st:'CONFLICT', ev:['db/migrations/0006_line_view.sql:46-52 «upd_date» в списке 11','SQL:invoice.date/kind — отдельной таблицы УПД нет; семантика УПД vs счёт не определена кодом'] },
  upd_number: { st:'CONFLICT', ev:['db/migrations/0006_line_view.sql:46-52 «upd_number» в списке 11','SQL:invoice.number — отдельной таблицы УПД нет'] },
  supplier_ship_territory: { st:'MISSING', ev:['db/migrations/0006_line_view.sql:46-52 «supplier_ship_territory» в списке 11','в information_schema нет столбца territory в receipt/supplier_order/shipment'] },
  supplier_order_date: { st:'MISSING', ev:['db/migrations/0006_line_view.sql:46-52 «supplier_order_date» в списке 11','SQL:supplier_order.date существует; line.supplier_order_id→join возможен, в view не отдан'] },
  delivery_term: { st:'CONFLICT', ev:['db/migrations/0006_line_view.sql:46-52 «delivery_term» в списке 11','db/migrations/0006_line_view.sql:22-24 + src/views/lines.ts:55-56 «Поставка»: delivery_days у предложения (0=со склада, NULL=срок не указан) — источник-SELECTION есть, в view не отдан'] },
  comment: { st:'DIRECT', db:'line.comment', vw:'comment', r:'GET /lines', rf:'comment', w:'PATCH /lines/{id}', wf:'comment', wo:'DIRECT_FIELD_EDIT', g:'deniedColumn+If-Match', uis:'IMPLEMENTED', uiel:'lines-table th.Комментарий c-comment data-filter=comment', ed:'text(canon)', ev:['src/lines-fields.ts:56','src/views/lines.ts:118','db/migrations/0006_line_view.sql:138'] },
  comment_2: { st:'DIRECT', db:'line.comment2', vw:'comment2', r:'GET /lines', rf:'comment2', w:'PATCH /lines/{id}', wf:'comment2', wo:'DIRECT_FIELD_EDIT', g:'deniedColumn+If-Match', uis:'NO_UI', ed:'text(canon)', ev:['src/lines-fields.ts:57','db/migrations/0006_line_view.sql:139'] },
  extra_flag: { st:'DIRECT', db:'line.extra_flag (boolean)', r:'— (нет в line_view; API не возвращает)', rf:null, wo:'UNSUPPORTED', uis:'NO_UI', ed:'checkbox(canon)', ev:['SQL:information_schema line.extra_flag boolean YES (колонка есть)','src/lines-fields.ts:47-65 extra_flag отсутствует в EDITABLE','grep src: extra_flag нигде не встречается (ни UI, ни API, ни view, ни PATCH)'] },
};

const CSV_HEAD = ['canonical_id','canonical_order','canonical_title','canonical_group','canonical_type','db_source','db_status','view_field','api_read','api_write','write_operation','admin_rights','writable','effective_editability','ui_status','editor','reference_source','autocomplete','calculation','validation','test_coverage','implementation_status','confidence','evidence','blockers'];
const rows: any[] = []; const problems: string[] = []; const mStatus: Record<string, number> = {};
for (const c of cols) {
  const f = C[c.id]; if (!f) { problems.push('SV-12/SV-10: no facts for ' + c.id); continue; }
  const wo = f.wo ?? 'UNKNOWN'; const st = f.st ?? 'UNKNOWN';
  const adm = c.role_rules?.admin ?? {};
  const adminRights = (typeof adm.rights_mask === 'string' && adm.rights_mask.length === 15) ? adm.rights_mask : '???????????????';
  let eff: string;
  if (adminRights.includes('c')) eff = 'VISIBLE_RESTRICTED';
  else if (adminRights.includes('.')) eff = 'HIDDEN';
  else if (wo === 'CALCULATED_ONLY') eff = 'VISIBLE_READONLY';
  else if (wo === 'DIRECT_FIELD_EDIT' || wo === 'REFERENCE_SELECTION' || wo === 'WORKFLOW_TRANSITION') eff = 'VISIBLE_EDITABLE';
  else if (wo === 'DOCUMENT_REGISTRATION' || wo === 'STOCK_OPERATION') eff = 'ACTION_REQUIRED';
  else if (wo === 'READ_ONLY' || wo === 'UNSUPPORTED') eff = 'VISIBLE_READONLY';
  else eff = 'UNKNOWN';
  const dbSrc = [f.db ?? null, f.vw ? 'line_view.' + f.vw : null].filter(Boolean).join('; ');
  const uiStatus = f.uis ?? (st === 'MISSING' ? 'NO_UI' : 'NOT_VERIFIED');
  const implStatus = uiStatus === 'IMPLEMENTED' && (wo === 'DIRECT_FIELD_EDIT' || wo === 'WORKFLOW_TRANSITION') ? 'FULLY_IMPLEMENTED'
    : uiStatus === 'IMPLEMENTED' ? 'PARTIALLY_IMPLEMENTED'
    : st === 'MISSING' ? 'MISSING'
    : st === 'CONFLICT' ? 'CONFLICT'
    : uiStatus === 'NO_UI' ? 'BACKEND_READY_UI_MISSING'
    : 'NOT_VERIFIED';
  const row = { canonical_id: c.id, canonical_order: c.order, canonical_title: c.title, canonical_group: c.group,
    canonical_type: c.data_type?.value ?? null, db_source: dbSrc || null, db_status: st, view_field: f.vw ?? null,
    api_read: f.r ?? null, api_write: f.w ?? null, write_operation: wo, admin_rights: adminRights,
    writable: c.writable?.value ?? null, effective_editability: eff, ui_status: uiStatus, editor: f.ed ?? null,
    reference_source: f.cat ?? null, autocomplete: null, calculation: f.calc ?? null,
    validation: 'PATCH /lines/{id}: поле∈EDITABLE (src/lines-fields.ts:47-65) + If-Match версия + not deleted; cost-поля закрыты storekeeper/mechanic (src/domain/columns.ts:24-27); статус — только WORKFLOW_TRANSITION (src/lines-transitions.ts, src/lines-steps.ts); Х-роль выключен (src/auth.ts:39 — только PROTO_ALLOW_X_ROLE=1)',
    test_coverage: 'файлы: tests/integration/api-lines.test.ts, tests/integration/lines-ui.test.ts, tests/canon/columns-completeness.test.ts, tests/canon/positions-coverage.test.ts — траектории подтверждены статически (файл:строка); выполнение тестов (могут менять данные) запрещено заданием → PASS/факт выполнения НЕ подтверждается',
    implementation_status: implStatus, confidence: 'EXPLICIT', evidence: (f.ev ?? []).join(' | '),
    blockers: st === 'MISSING' ? 'этап 3: документы не заполняют line_view (db/migrations/0006_line_view.sql:46-52)' : st === 'CONFLICT' ? 'двойной источник/неопределённая семантика — решение владельца' : (f.g ?? null) };
  rows.push(row);
  mStatus[implStatus] = (mStatus[implStatus] || 0) + 1;
}
if (rows.length !== 58) problems.push('SV-07: coverage rows=' + rows.length + ' expected 58');
const uniqIds = new Set(rows.map((r) => r.canonical_id));
if (uniqIds.size !== 58) problems.push('SV-10/SV-11: unique ids=' + uniqIds.size);
const orderOk = rows.every((r, i) => r.canonical_order === i + 1);
if (!orderOk) problems.push('SV-03/SV-12: order not 1..58 contiguous');
const emptyStatus = rows.filter((r) => !r.db_status);
if (emptyStatus.length) problems.push('SV-13: empty db_status=' + emptyStatus.length);
const implSet = new Set(['FULLY_IMPLEMENTED','BACKEND_READY_UI_MISSING','PARTIALLY_IMPLEMENTED','LEGACY_ONLY','MISSING','CONFLICT','NOT_VERIFIED']);
const allInSet = rows.every((r) => implSet.has(r.implementation_status));
const sumOk = Object.values(mStatus).reduce((a, b) => a + b, 0) === 58;
if (!allInSet || !sumOk) problems.push('SV-M1: statuses not exclusive/sum!=58: ' + JSON.stringify(mStatus));
const noPassProof = rows.filter((r) => r.implementation_status === 'FULLY_IMPLEMENTED' && !r.evidence);
if (noPassProof.length) problems.push('SV-14: FULLY_IMPLEMENTED without evidence=' + noPassProof.length);
const csvLines = [CSV_HEAD.join(','), ...rows.map((r) => CSV_HEAD.map((h) => JSON.stringify(r[h] ?? null)).join(','))];
mkdirSync(REP, { recursive: true });
writeFileSync(resolve(REP, '02-column-coverage.json'), JSON.stringify({ meta: { phase: 'J.2', columns: 58, generated_by: 'tools/canon-arm-audit/gen-coverage.ts' }, rows }, null, 0), 'utf8');
writeFileSync(resolve(REP, '02-column-coverage.csv'), csvLines.join('\n') + '\n', 'utf8');
writeFileSync(resolve(WORK, 'c-status-summary.json'), JSON.stringify({ rows: rows.length, csv_lines: csvLines.length, status_counts: mStatus, problems }, null, 0), 'utf8');
writeFileSync(resolve(WORK, 'c-wo.json'), JSON.stringify(Object.fromEntries(cols.map((c) => [c.id, (C[c.id]?.wo) ?? 'UNKNOWN'])), null, 0), 'utf8');
console.log('COVERAGE rows=' + rows.length + ' csv_lines(with header)=' + csvLines.length + ' status=' + JSON.stringify(mStatus));
console.log('PROBLEMS=' + (problems.length ? problems.join(' | ') : 'NONE'));
process.exit(problems.length ? 1 : 0);