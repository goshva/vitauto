import {purchaseOrganizations} from './supplier-draft.ts';
import {canEditLineType,lineTypes,setLineType} from './line-service-type.ts';
import { bindWorkOrder, needsWorkOrder, workOrderChoices } from './line-work-order.ts';
import { canPlanShipment } from './domain/shipment-plan.ts';
import { canConfirmCustomerReceipt, canConfirmPicking, customerReceiptStep } from './domain/step-move.ts';
import { virtualCard,virtualDecision } from './virtual-buy.ts';
import { billingPreview } from './billing-preview.ts';
import {linkedPurchase} from './mixed-receipt.ts';
import { serviceChoices,setLineServices } from './line-services.ts';
import { planForLine } from './mechanic-services.ts';
import { canReceiveLine,receiveLine,receiptCard } from './line-receipt.ts';
import { transferAction } from './zone-task-action.ts';
import { transferCard } from './zone-tasks.ts';
import { bindCatalogPart } from './line-catalog.ts';
import { pickingDocs } from './picking.ts';
import { processById } from './domain/process-map.ts';
import { purchasePoint, cardPurchase } from './card-purchase.ts';
import { mixedSuppliers } from './mixed-order.ts';
import { incomingRequest } from './line-tasks.ts';
import { processTimeline, reviewProcess, warehouseCardStep } from './process-review.ts';
import { stepFacts } from './step-evidence.ts';
import { Hono } from 'hono';
import { roleOf, userIdOf } from './auth.ts';
import { pool } from './db.ts';
import { uuid } from './domain/uuid.ts';
import { manualLineField } from './domain/manual-line-fields.ts';
import { projectCanonLine } from './domain/canon-projection.ts';
import { pricingCells } from './domain/line-pricing.ts';
import { cardReturns } from './order-action-ui.ts';
import { lineStock, reservationCard } from './line-reservation.ts';
import { actorOfId } from './selection.ts';
import { displayValue } from './views/cell-value.ts';
import { statusTitle } from './domain/status.ts';
import { saveLineShipment, shipmentChoices } from './line-shipment.ts';
import { dispatchStep } from './shipment-dispatch.ts';
import { bindLineCar } from './line-car.ts';
import { bindLineCarAttrs } from './line-car-attrs.ts';

export const lineCard = new Hono();
lineCard.post('/ui/lines/:id/work-order',bindWorkOrder);
lineCard.post('/ui/lines/:id/virtual-buy',virtualDecision);
lineCard.post('/ui/lines/:id/service-type',setLineType);
lineCard.post('/ui/lines/:id/services',setLineServices);
lineCard.post('/ui/lines/:id/receive',receiveLine);
lineCard.post('/ui/lines/:id/transfer',transferAction);
// Открытая карточка ожидает склад. Полные данные запрашиваются только при изменении.
lineCard.get('/ui/lines/:id/transfer',async c=>{
  if (roleOf(c)!=='manager') return c.notFound();
  const id=uuid.safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  const {rows:[state]}=await pool.query(`select l.version,t.id,t.seen_at,t.done_at
    from line l left join zone_task t on t.line_id=l.id
    where l.id=$1 and not l.deleted order by t.created_at desc limit 1`,[id.data]);
  c.header('Cache-Control','private, no-store');
  return state ? c.json(state) : c.notFound();
});
lineCard.post('/ui/lines/:id/catalog', bindCatalogPart);
lineCard.post('/ui/lines/:id/shipment', saveLineShipment);
lineCard.post('/ui/lines/:id/car', bindLineCar);
lineCard.post('/ui/lines/:id/car-attrs', bindLineCarAttrs);
// Та же граница заказа, что у списка строк. Работы и услуги не входят в состав деталей.
const orderItems = `from line_order_scope current_line
  join line_order_scope item on item.order_key=current_line.order_key and item.operation=current_line.operation
  join line l on l.id=item.id
  left join nomenclature n on n.id=l.nomenclature_id
  where current_line.id=$1 and (n.kind='good' or
    (n.kind is null and l.norm_hours is null and l.service_type_id is null))`;

lineCard.get('/ui/lines/:id/order-items', async c => {
  const id=uuid.safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  const {rows}=await pool.query(`select v.id, v."order" as position,
      coalesce(v.nomenclature,v."factName") as name,
      coalesce(v."nomenclatureArticle",v."factArticle") as article,
      coalesce(v.quantity::text,v."factQty") as quantity,
      coalesce(v."nomenclatureUnit",v."factUnit") as unit
    from line_view v where v.id in (select l.id ${orderItems})
    order by v."order" desc`,[id.data]);
  c.header('Cache-Control','private, no-store');
  return c.json(rows);
});

lineCard.get('/ui/lines/:id/card', async c => {
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  const actor = userIdOf(c), role = roleOf(c);
  // Карточке не нужны группировка всего списка и предложения поставщиков.
  const sql = `select v.*, l.service_category_id as "categoryId",category.name as "categoryName", a."customerPaid",a."supplierPaid", l.to_order as "toOrder", (select count(*)::int ${orderItems}) as "itemCount", l.version,l.process_id as "processId",l.process_step as "processStep",
    ${lineStock('v')}, (select author_id from customer_order where id=l.customer_order_id) as "orderAuthor",
    demo.examples as "demoExamples",n.full_name as "partFullName",n.id as "partId",n.analog_code as "analogCode",n.kind as "itemKind",l.shipment_doc_id,
    l.planned_shipment_date::text as "plannedShipmentDate",l.planned_shipment_number as "plannedShipmentNumber",l.car_id as "carId",
    coalesce(l.customer_id,(select counterparty_id from customer_order where id=l.customer_order_id)) as "carCustomerId",
    case when ${linkedPurchase} then l.parent_line_id end as "pairedSale",
    case when l.process_id='mixed_order' and l.process_step in (5,12) then
      (select case when old_value ~ '^[0-9]+$' then old_value::int
                   when action='create' and details ? 'sourceLine' then 3 end
         from audit_log where entity='line' and entity_id=l.id and field='process_step'
           and new_value=l.process_step::text and details->>'process'=l.process_id
         order by at desc,id desc limit 1) end as "previousStep",
    exists(select 1 from line_selection where line_id=l.id and actor_id=$2) as "actorMarked"
    from line l join line_view v on v.id=l.id left join line_allocations a on a.line_id=l.id
    left join nomenclature n on n.id=l.nomenclature_id
    left join service_kind category on category.id=l.service_category_id
    left join demo_line_examples demo on demo.line_id=l.id
    where l.id=$1 and not l.deleted`;
  const { rows } = await pool.query(sql,[id.data,actorOfId(actor)]);
  const row = rows[0];
  if (!row) return c.json({message:'Строка не найдена или удалена.'},404);
  c.header('Cache-Control','private, no-store');
  const receipt = ['admin','manager','storekeeper'].includes(role) && row.operation==='sale' && row.processId
    ? await receiptCard(id.data) : null;
  const dates = await pool.query(`select
      so.date as supplier_order_date, so.receipt_date as expected_receipt_date,
      r.date as actual_receipt_date,
      (select i.date from invoice i where i.supplier_order_id=so.id and i.deleted_at is null order by i.date desc,i.id desc limit 1) as invoice_date
    from line l left join supplier_order so on so.id=l.supplier_order_id and so.deleted_at is null
    left join receipt r on r.id=l.receipt_id and r.deleted_at is null and r.posted
    where l.id=$1`,[id.data]);
  const dateRow=dates.rows[0] ?? {};
  const editableType=canEditLineType(role,actor,{...row,authorId:row.orderAuthor});
  const category={id:row.categoryId,name:row.categoryName,options:editableType ? await lineTypes() : null};
  const cells = pricingCells(projectCanonLine(row,role).cells,role,row).map(cell => {
    if (cell.id==='service_type') return {id:cell.id,title:'Вид услуги',value:category.name,state:category.id?'VALUE':'NULL_VALUE'};
    if (!row.shipment_doc_id && (cell.id === 'shipment_date' || cell.id === 'shipment_number')) {
      const date = cell.id === 'shipment_date';
      const value = date ? row.plannedShipmentDate : row.plannedShipmentNumber;
      const edit = role === 'admin' && canPlanShipment(row.operation, false, row.status, row.processId, row.processStep);
      if (edit || value) return { id:cell.id, title:cell.title, value:edit ? value : displayValue(cell.id,value),
        state:value ? 'VALUE' : 'NULL_VALUE', field:edit ? 'planned_' + cell.id : null, editor:date ? 'date' : 'text' };
    }
    const sourcedDate = cell.id==='supplier_order_date' ? dateRow.supplier_order_date
      : cell.id==='receipt_date' ? dateRow.actual_receipt_date
      : cell.id==='upd_date' && receipt?.posted ? receipt.date
      : cell.id==='invoice_date' ? dateRow.invoice_date
      : cell.id==='delivery_term' ? dateRow.expected_receipt_date : null;
    if (sourcedDate) return {...cell,value:displayValue(cell.id,sourcedDate),state:'VALUE',sourceStatus:'JOIN'};
    if (receipt?.posted && ['upd_number','upd_date','receipt_date'].includes(cell.id))
      return {id:cell.id,title:cell.title,value:cell.id==='upd_number'?receipt.number:cell.id==='upd_date'?receipt.date:receipt.received};
    const field = role==='manager' && (row.orderAuthor!==actorOfId(actor) || ['closed','shipped','return'].includes(row.status))
      ? null : manualLineField(cell.id,role);
    const value = cell.id === 'code_aa' && row.analogCode
      ? `Внутренний: ${cell.value} · Код аналога: ${row.analogCode}`
      : displayValue(cell.id, cell.value);
    return { id:cell.id, title:cell.title, value, state:cell.state, demo:cell.sourceStatus === 'DEMO',
      field, editor:cell.editor };
  });
  const stage = row.operation==='sale' ? dispatchStep(row.processId,row.processStep) : null;
  const args:unknown[] = [id.data];
  const intake = (role === 'admin' || role === 'manager') && [1,2].includes(row.processStep) && !!(await pool.query(
    `select 1 from line l where l.id=$1 and not l.deleted and ${incomingRequest(args)}`,args)).rowCount;
  const point = purchasePoint(row.operation,row.processId,row.processStep);
  const step = row.processId && processById(row.processId)?.steps.find(s=>s.n===row.processStep);
  const serviceAtSelection = row.itemKind==='service' && step?.nodes.includes('M2') && processById(row.processId)?.steps.some(s=>s.n===row.processStep+1 && s.nodes.includes('M3'));
  const catalog = row.itemKind!=='service' && step?.nodes.includes('M2') && row.operation==='sale' && row.status==='new'
    && (role==='manager' || role==='admin') ? {
      article:row.factArticle, name:row.factName, quantity:row.quantity,
      linked:row.partFullName || row.nomenclature, linkedArticle:row.nomenclatureArticle, previousId:row.partId,
    } : null;
  const virtualBuy = row.processId==='virtual_buy' && row.processStep>=4 ? await virtualCard(id.data,role) : null;
  const assembly = step?.nodes.includes('K3');
  const picking = step?.nodes.includes('M9') && step.roles.includes(role);
  const task = ['admin','storekeeper','manager'].includes(role) ? (await pickingDocs(undefined,id.data))[0]?.id : undefined;
  const receiving = row.operation==='sale' && step?.nodes.includes('K1') && processById(row.processId)?.steps.find(s=>s.n===row.processStep+1)?.nodes.includes('K2');
  const owner = step && warehouseCardStep(row.processId,step,role);
  const facts = (assembly ? canConfirmPicking(role) : role === 'admin' || owner || picking || (role === 'manager' && (point || serviceAtSelection))) ? await stepFacts(pool,id.data) : null;
  const route = facts ? reviewProcess(row.processId,row.processStep,row.status,facts) : null;
  const workOrderLink = facts && step && needsWorkOrder(row.processId,row.processStep)
    ? facts.work ? {linked:facts.work} : await workOrderChoices(c,id.data)
    : null;
  const purchase = point === 'M4' && facts ? await cardPurchase(facts,row) : null;
  const vendors=route?.mixed && !route.mixed.existing && facts?.part && ['manager','admin'].includes(role)
    ? await mixedSuppliers(facts.part) : undefined;
  const organizations=vendors?.length || (purchase && 'suppliers' in purchase) ? await purchaseOrganizations(id.data) : undefined;
  const supplierOrder = (role === 'admin' || role === 'manager')
    ? (await pool.query(`select so.id,so.number,so.status,so.version from line l join supplier_order so on so.id=l.supplier_order_id
        where l.id=$1 and so.deleted_at is null`,[id.data])).rows[0] : null;
  const billing=step?.nodes.find((n:string)=>n==='P1'||n==='M7');
  if (billing && supplierOrder)
    supplierOrder.preview=await billingPreview(supplierOrder,id.data,row.version);
  const transfer = await transferCard(id.data,actor,role);
  if (transfer && !transfer.done_at && role==='manager' && step?.roles.includes('manager'))
    transfer.waitingForKeeper=true;
  const prepare = stage==='M12' && ['manager','admin'].includes(role) && row.status==='ready_to_ship' && (!transfer || !!transfer.done_at);
  const issue = stage==='K5' && ['storekeeper','admin'].includes(role) && row.status==='ready_to_ship';
  const editShipment = row.operation==='sale' && (!row.shipmentDate || !row.shipmentNumber?.trim())
    && (prepare || (role==='admin' && !stage));
  const docs = editShipment || (stage && ['manager','storekeeper','admin'].includes(role))
    ? await shipmentChoices(id.data) : null;
  const shipment = editShipment && docs ? {...docs,automatic:prepare,plannedDate:row.plannedShipmentDate,plannedNumber:row.plannedShipmentNumber} : null;
  const dispatch = stage && docs ? {stage,prepare,issue,document:docs.linked} : null;
  const work = role==='mechanic' && actor && row.operation==='sale' ? await planForLine(id.data,actor) : null;
  const services=await serviceChoices(id.data,role);
  const {rows:links} = await pool.query(`select field,comment,details from audit_log
    where entity='line' and entity_id=$1 and field in ('process_source','process_clone') order by at`,[id.data]);
  const customerReceipt=customerReceiptStep(row.processId,row.processStep)
    ? {canConfirm:canConfirmCustomerReceipt(role) && !!actor && row.operation==='sale',number:row.shipmentNumber}
    : null;
  const received=step?.nodes.includes('M15') && ['manager','storekeeper','admin'].includes(role)
    ? (await pool.query(`select at,login,details->'customerReceipt'->>'method' as method,
        details->'customerReceipt'->>'comment' as comment from audit_log
        where entity='line' and entity_id=$1 and field='process_step' and role in ('manager','admin')
          and details->>'process'=$2 and details->'customerReceipt'->>'received'='true'
        order by at desc limit 1`,[id.data,row.processId])).rows[0] : null;
  const documentControl=role==='admin' && step?.nodes.includes('M15') && row.status==='shipped'
    ? row.shipment_doc_id : null;
  const serviceReserve=serviceAtSelection && facts ? {work:facts.work,parts:facts.work ? (await pool.query(`select v.id as "workPartId",v.nomenclature as name,v."nomenclatureArticle" as article,
    v.quantity,v."nomenclatureUnit" as unit from line_view v where v.id in (select l.id ${orderItems} and n.kind='good' and l.work_order_id=$2)`,[id.data,facts.work])).rows : []} : null;
  const zones=((receiving && canReceiveLine(role)) || (dispatch && (issue || role==='storekeeper'))) ?
    (await pool.query(`select z.id,z.name from warehouse_zone z where z.predefined and not z.inactive and z.deleted_at is null
      and exists(select 1 from storage_cell sc where sc.zone_id=z.id and not sc.inactive and not sc.blocked and sc.deleted_at is null)
      order by z.sort`)).rows : [];
  const carId = row.carId ?? (await pool.query(`select sh.car_id from line l left join shipment sh on sh.id=l.shipment_doc_id and sh.deleted_at is null where l.id=$1`,[id.data])).rows[0]?.car_id ?? null;
  const canBindCar = ['admin','manager'].includes(role);
  const cars = canBindCar ? (await pool.query(`select c.id, c.code, c.name, c.customer_id as "customerId",
      max(a.value_value) filter (where a.attr_kind='brand') as brand,
      max(a.value_value) filter (where a.attr_kind='model') as model,
      max(a.value_value) filter (where a.attr_kind='aggregate') as aggregate,
      max(a.value_value) filter (where a.attr_kind='plate') as plate,
      max(a.value_value) filter (where a.attr_kind='chassis') as chassis,
      max(a.value_value) filter (where a.attr_kind='vin') as vin,
      max(a.value_value) filter (where a.attr_kind='engine') as engine
    from car c left join car_attribute a on a.car_id=c.id and a.deleted_at is null
    where c.deleted_at is null and not c.inactive and (c.customer_id is null or c.customer_id=$1)
    group by c.id order by c.customer_id nulls last,c.code,c.name,c.id`,[row.carCustomerId])).rows : [];
  const reservation=actor && ['admin','manager'].includes(role) ? await reservationCard(id.data,actor,role==='admin') : null;
  const reserveHint=!reservation && row.operation==='sale' && ['admin','manager'].includes(role)
      && ['new','ordered','reserve'].includes(row.status) && row.itemKind!=='service'
    ? !row.nomenclature ? 'Для резерва сначала сопоставьте деталь с номенклатурой.'
      : row.status==='reserve' ? 'Резерв уже оформлен. Проверьте связанные складские документы и задачи.'
      : 'Резерв доступен на подборе M2 до оформления закупки или отгрузки. Проверьте этап и связанные документы.'
    : '';
  const returnsHtml=((row.operation==='sale' && Number(row.shippedQty)>0) || Number(row.receivedQty)>0) && ['admin','manager','storekeeper'].includes(role)
    ? await cardReturns(id.data) : '';
  return c.json({id:id.data,workOrderLink,returnsHtml,reserveHint,reservation,zones,serviceReserve,pairedSale:row.pairedSale,vendors,organizations,documentControl,customerReceipt,received,virtualBuy,dispatch,nodes:step?.nodes??[],links,comparison:row.operation==='sale' && (row.factName || row.factArticle) ? {
    client:[row.factArticle,row.factName], internal:[row.nomenclatureArticle,row.nomenclature],
  } : null,partId:row.itemKind==='good' && ['admin','manager'].includes(role) ? row.partId : null,
    category,services,work,transfer,receipt:receipt?.posted ? receipt : null,
    receiving:receiving && receipt && receipt.posted==null ? {...receipt,canAct:canReceiveLine(role)} : null,billing,catalog,task,route,intake,purchase,supplierOrder,
    timeline:row.previousStep ? {...processTimeline(row.processId),previous:row.previousStep} : processTimeline(row.processId),
    shipment,number:row.internalOrderNumber ?? row.clientOrderNumber,statusTitle:row.toOrder && row.status==='new'?'К дозаказу':statusTitle(row.status),
    process:row.processId,step:row.processStep,version:row.version,cells,position:row.order,itemCount:row.itemCount,
    carId, cars, carCustomerId:row.carCustomerId, canBindCar, directCarId:row.carId,
    item:{name:row.nomenclature ?? row.factName,article:row.nomenclatureArticle ?? row.factArticle,
      quantity:row.quantity ?? row.factQty,unit:row.nomenclatureUnit ?? row.factUnit}});
});
