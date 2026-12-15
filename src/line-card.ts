import { serviceChoices,setLineServices } from './line-services.ts';
import { planForLine } from './mechanic-services.ts';
import { receiveLine,receiptCard } from './line-receipt.ts';
import { transferAction } from './zone-task-action.ts';
import { transferCard } from './zone-tasks.ts';
import { bindCatalogPart } from './line-catalog.ts';
import { pickingDocs } from './picking.ts';
import { processById } from './domain/process-map.ts';
import { purchasePoint, cardPurchase, canOrderAt } from './card-purchase.ts';
import { incomingRequest } from './line-tasks.ts';
import { processTimeline, reviewProcess, warehouseCardStep } from './process-review.ts';
import { stepFacts } from './step-evidence.ts';
import { Hono } from 'hono';
import { roleOf, userIdOf } from './auth.ts';
import { pool } from './db.ts';
import { uuid } from './domain/uuid.ts';
import { manualLineField } from './domain/manual-line-fields.ts';
import { projectCanonLine } from './domain/canon-projection.ts';
import { actorOfId } from './selection.ts';
import { displayValue } from './views/cell-value.ts';
import { statusTitle } from './domain/status.ts';
import { saveLineShipment, shipmentChoices } from './line-shipment.ts';

export const lineCard = new Hono();
lineCard.post('/ui/lines/:id/services',setLineServices);
lineCard.post('/ui/lines/:id/receive',receiveLine);
lineCard.post('/ui/lines/:id/transfer',transferAction);
lineCard.post('/ui/lines/:id/catalog', bindCatalogPart);
lineCard.post('/ui/lines/:id/shipment', saveLineShipment);
lineCard.get('/ui/lines/:id/card', async c => {
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  const actor = userIdOf(c), role = roleOf(c);
  // Карточке не нужны группировка всего списка и предложения поставщиков.
  const sql = `select v.*, l.version,l.process_id as "processId",l.process_step as "processStep",
    demo.examples as "demoExamples",n.analog_code as "analogCode",n.kind as "itemKind",
    exists(select 1 from line_selection where line_id=l.id and actor_id=$2) as "actorMarked"
    from line l join line_view v on v.id=l.id
    left join nomenclature n on n.id=l.nomenclature_id
    left join demo_line_examples demo on demo.line_id=l.id
    where l.id=$1 and not l.deleted`;
  const { rows } = await pool.query(sql,[id.data,actorOfId(actor)]);
  const row = rows[0];
  if (!row) return c.json({message:'Строка не найдена или удалена.'},404);
  c.header('Cache-Control','private, no-store');
  const { rows: parts } = await pool.query(
    `select case when l.work_order_id=current_line.work_order_id and n.kind='good' then l.id end as "workPartId",
            coalesce(n.name, f.fact_name) as name, coalesce(n.article, f.fact_article) as article,
            coalesce(l.quantity::text, f.fact_qty) as quantity, coalesce(u.name, f.fact_unit) as unit
       from line current_line
       join line l on l.operation = current_line.operation and not l.deleted
        and case when current_line.operation = 'purchase' and current_line.supplier_order_id is not null
                 then l.supplier_order_id = current_line.supplier_order_id
                 else l.customer_order_id = current_line.customer_order_id end
       left join nomenclature n on n.id = l.nomenclature_id
       left join unit u on u.id = n.unit_id
       left join line_fact f on f.id = l.id
      where current_line.id = $1 and n.kind is distinct from 'service'
        and (n.kind = 'good' or (l.norm_hours is null and l.service_type_id is null))
        and coalesce(n.name, f.fact_name, n.article, f.fact_article) is not null
      order by name, article, l.id`, [id.data]);
  const receipt = ['admin','manager','storekeeper'].includes(role) && row.operation==='sale' && row.processId
    ? await receiptCard(id.data) : null;
  const cells = projectCanonLine(row,role).cells.map(cell => {
    if (receipt?.posted && ['upd_number','upd_date','receipt_date'].includes(cell.id))
      return {id:cell.id,title:cell.title,value:cell.id==='upd_number'?receipt.number:cell.id==='upd_date'?receipt.date:receipt.received};
    const field = manualLineField(cell.id,role);
    const value = cell.id === 'code_aa' && row.analogCode
      ? `Внутренний: ${cell.value} · Код аналога: ${row.analogCode}`
      : displayValue(cell.id, cell.value);
    return { id:cell.id, title:cell.title, value, state:cell.state, demo:cell.sourceStatus === 'DEMO',
      field, editor:cell.editor };
  });
  const shipment = role==='admin' && row.operation==='sale' && (!row.shipmentDate || !row.shipmentNumber?.trim())
    ? await shipmentChoices(id.data) : null;
  const args:unknown[] = [id.data];
  const intake = (role === 'admin' || role === 'manager') && [1,2].includes(row.processStep) && !!(await pool.query(
    `select 1 from line l where l.id=$1 and not l.deleted and ${incomingRequest(args)}`,args)).rowCount;
  const point = purchasePoint(row.operation,row.processId,row.processStep);
  const step = row.processId && processById(row.processId)?.steps.find(s=>s.n===row.processStep);
  const service = row.itemKind==='service';
  const catalog = !service && step?.nodes.includes('M2') && row.operation==='sale' && row.status==='new'
    && (role==='manager' || role==='admin') ? {
      article:row.factArticle, name:row.factName, quantity:row.quantity,
      linked:row.nomenclature, linkedArticle:row.nomenclatureArticle,
    } : null;
  const assembly = step?.nodes.includes('K3');
  const picking = step?.nodes.includes('M9') && step.roles.includes(role);
  const task = ['admin','storekeeper','manager'].includes(role) ? (await pickingDocs(undefined,id.data))[0]?.id : undefined;
  const receiving = row.operation==='sale' && step?.nodes.includes('K1') && processById(row.processId)?.steps.find(s=>s.n===row.processStep+1)?.nodes.includes('K2');
  const owner = step && warehouseCardStep(row.processId,step,role);
  const serviceAtSelection = service && step?.nodes.includes('M2') &&
    processById(row.processId)?.steps.some(s=>s.n===row.processStep+1 && s.nodes.includes('M3'));
  const facts = (assembly ? role === 'storekeeper' : role === 'admin' || owner || picking || (role === 'manager' && (point || serviceAtSelection))) ? await stepFacts(pool,id.data) : null;
  const route = facts ? reviewProcess(row.processId,row.processStep,row.status,facts) : null;
  const purchase = canOrderAt(point) && facts && (role==='manager' || role==='admin')
    ? await cardPurchase(facts,row.status) : null;
  const supplierOrder = (role === 'admin' || role === 'manager')
    ? (await pool.query(`select so.id,so.number from line l join supplier_order so on so.id=l.supplier_order_id
        where l.id=$1 and so.deleted_at is null`,[id.data])).rows[0] : null;
  const requiresAdmin = point==='M13' && role==='manager';
  const transfer = await transferCard(id.data,actor,role);
  const work = role==='mechanic' && actor && row.operation==='sale' ? await planForLine(id.data,actor) : null;
  const services=await serviceChoices(id.data,role);
  const {rows:links} = await pool.query(`select field,comment,details from audit_log
    where entity='line' and entity_id=$1 and field in ('process_source','process_clone') order by at`,[id.data]);
  const serviceReserve = serviceAtSelection && facts ? {work:facts.work} : null;
  return c.json({id:id.data,nodes:step?.nodes??[],links,requiresAdmin,serviceReserve,comparison:row.operation==='sale' && (row.factName || row.factArticle) ? {
    client:[row.factArticle,row.factName], internal:[row.nomenclatureArticle,row.nomenclature],
  } : null,services,work,transfer,receipt:receipt?.posted ? receipt : null,
    receiving:receiving && receipt && receipt.posted==null ? {...receipt,canAct:role==='storekeeper'} : null,billing:step?.nodes.find((n:string)=>n==='P1'||n==='M7'),catalog,task,route,intake,purchase,supplierOrder,timeline:processTimeline(row.processId),shipment,number:row.internalOrderNumber ?? row.clientOrderNumber,statusTitle:statusTitle(row.status),
    process:row.processId,step:row.processStep,version:row.version,cells,parts});
});
