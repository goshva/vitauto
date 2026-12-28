import { createSupplierDraft } from './supplier-draft.ts';
import { purchasePoint } from './card-purchase.ts';
import { assertNoTransfer } from './zone-tasks.ts';
import type { Context } from 'hono';
import { z } from 'zod';
import { userIdOf,roleOf } from './auth.ts';
import { pool } from './db.ts';
import { record } from './audit.ts';
import { uuid } from './domain/uuid.ts';
import { lockOrder } from './order-scope.ts';
import { lockNomenclatures } from './stock-moves.ts';
import { checkDispatch,createShipmentDraft,resolveShipmentPlan,readyForDraft } from './shipment-dispatch.ts';
import { linesPanel,filtersOfBody } from './lines-ui.ts';
import { canonLoadRows } from './lines-query.ts';
import { Problem,problemResponse } from './problem.ts';

const request=z.object({
  confirmed:z.literal('true'),orderScope:z.string().regex(/^[a-f0-9]{32}\/\d+$/),
  items:z.array(z.object({id:uuid,version:z.number().int().positive()})).min(1),
});

const purchaseRequest=request.extend({kind:z.literal('purchase'),organizationId:uuid.optional(),supplierId:uuid});
const shipmentRequest=request.extend({kind:z.literal('shipment'),date:z.iso.date()});

export const prepareShipment=(c:Context)=>prepare(c,'shipment');
export const preparePurchase=(c:Context)=>prepare(c,'purchase');

function currentLinesUrl(c:Context) {
  const base=new URL(c.req.url);
  try {
    const current=new URL(c.req.header('HX-Current-URL')??'/lines?view=sales',base);
    return current.origin===base.origin && current.pathname==='/lines'
      ? current.pathname+current.search+current.hash
      : '/lines?view=sales';
  } catch { return '/lines?view=sales'; }
}

async function prepare(c:Context,kind:'shipment'|'purchase') {
  const actor=userIdOf(c);
  if (!actor || roleOf(c)!=='manager')
    return problemResponse(c,new Problem(403,'step_role','Документ оформляет менеджер.'));
  const form=await c.req.parseBody();
  let items:unknown;
  try { items=JSON.parse(String(form.items)); } catch { items=null; }
  const parsed=z.union([purchaseRequest,shipmentRequest]).safeParse({...form,kind,items,date:form.dispatchDate,supplierId:form.purchaseSupplier});
  if (!parsed.success || form.view==='purchases')
    return problemResponse(c,new Problem(400,'bad_request',kind==='purchase'?'Выберите поставщика и проверьте состав закупки.':'Проверьте дату и состав ведомости.'));
  const {orderScope}=parsed.data;
  const versions=new Map(parsed.data.items.map(l=>[l.id,l.version]));
  const ids=[...versions.keys()];
  const filters=filtersOfBody(form);
  const taskRole=filters.tasks==='all'?undefined:filters.tasks&&filters.tasks!=='mine'?filters.tasks:'manager';
  const visible=await canonLoadRows('sale',filters,taskRole || filters.number ? 500 : 100,actor,taskRole);
  const page=new Set(visible.map(l=>l.id));
  const changed=()=>new Problem(409,'selection_changed','Состав или данные строк изменились. Обновите список и проверьте выбор.');
  const db=await pool.connect();
  let number:string;
  try {
    await db.query('begin');
    await db.query('select pg_advisory_xact_lock(hashtextextended($1,1))',[actor]);
    await db.query("select pg_advisory_xact_lock(hashtext($1))",[kind==='purchase'?'supplier-order-number':'shipment-number']);
    const {rows}=await db.query(`select l.id,l.version,l.shipment_doc_id,l.nomenclature_id,l.warehouse_id,
        l.operation,l.status,l.quantity,l.supplier_order_id,l.supplier_id,l.customer_order_id,
        l.customer_id,l.contract_id,l.process_id,l.process_step
      from line_selection s join line l on l.id=s.line_id
      where s.actor_id=$1 and not l.deleted order by l.id for update of l,s`,[actor]);
    if (ids.length!==parsed.data.items.length || rows.length!==ids.length ||
        rows.some(l=>!page.has(l.id) || versions.get(l.id)!==l.version || l.shipment_doc_id)) throw changed();
    await lockOrder(db,ids,orderScope);
    const first=rows[0];
    if (parsed.data.kind==='purchase') {
      const {supplierId}=parsed.data;
      if (rows.some(l=>l.customer_order_id!==first.customer_order_id || l.process_id!==first.process_id ||
          l.process_step!==first.process_step || purchasePoint(l.operation,l.process_id,l.process_step)!=='M4' ||
          l.status!=='ordered' || !(Number(l.quantity)>0) || l.supplier_order_id ||
          (l.supplier_id && l.supplier_id!==supplierId))) throw changed();
      await assertNoTransfer(db,ids);
      const valid=await db.query(`select l.id from line l join nomenclature n on n.id=l.nomenclature_id
        join counterparty cp on cp.id=$2 and cp.is_supplier and not cp.inactive and cp.deleted_at is null
        where l.id=any($1::uuid[]) and not n.inactive and n.deleted_at is null
          and (l.supplier_offer_id is null or exists(select 1 from supplier_offer o
            where o.id=l.supplier_offer_id and o.nomenclature_id=n.id and o.supplier_id=cp.id and o.deleted_at is null))
        for share of cp,n`,[ids,supplierId]);
      if (valid.rowCount!==ids.length) throw changed();
      const draft=await createSupplierDraft(db,first.id,supplierId,actor,undefined,parsed.data.organizationId);
      number=draft.number;
      const linked=await db.query(`update line set supplier_order_id=$2,supplier_id=$3,version=version+1,updated_at=now()
        where id=any($1::uuid[]) and supplier_order_id is null`,[ids,draft.orderId,supplierId]);
      if (linked.rowCount!==ids.length) throw changed();
      await record(c,{entity:'supplier_order',entityId:draft.orderId,action:'create',newValue:number,
        details:{ids,supplierId,organizationId:draft.organizationId,confirmed:true}},db,{strict:true});
      for (const l of rows) await record(c,{entity:'line',entityId:l.id,action:'update',field:'supplier_order_id',
        newValue:draft.orderId,details:{number,supplierId,versionBefore:l.version,confirmed:true}},db,{strict:true});
    } else {
      const {date}=parsed.data;
      if (rows.some(l=>l.warehouse_id!==first.warehouse_id || l.customer_id!==first.customer_id ||
        l.contract_id!==first.contract_id || l.process_id!==first.process_id || l.process_step!==first.process_step))
        throw new Problem(409,'incompatible','Для одной ведомости нужны общий склад, заказчик, договор и шаг маршрута.');
      await lockNomenclatures(db,rows.map(l=>l.nomenclature_id));
      await checkDispatch(db,ids,'M12');
      if ((await readyForDraft(db,ids)).size!==ids.length)
        throw new Problem(409,'not_ready','Проверьте перемещения и резервы. Ведомость не создана.');
      number=(await resolveShipmentPlan(db,ids,{date})).number;
      const shipment=await createShipmentDraft(db,first.id,number,date,actor);
      const linked=await db.query(`update line set shipment_doc_id=$2,planned_shipment_date=null,planned_shipment_number=null,version=version+1,updated_at=now()
        where id=any($1::uuid[]) and shipment_doc_id is null`,[ids,shipment]);
      if (linked.rowCount!==ids.length) throw changed();
      await record(c,{entity:'shipment',entityId:shipment,action:'create',field:'number',newValue:number,
        details:{ids,date,confirmed:true}},db,{strict:true});
      for (const l of rows) await record(c,{entity:'line',entityId:l.id,action:'update',field:'shipment_doc_id',
        newValue:shipment,details:{number,date,versionBefore:l.version,confirmed:true}},db,{strict:true});
    }
    await db.query('commit');
  } catch (e) {
    await db.query('rollback');
    if (e instanceof Problem) return problemResponse(c,e);
    throw e;
  } finally { db.release(); }
  if (kind==='purchase') {
    c.header('HX-Redirect',currentLinesUrl(c));
    return c.body(null,200);
  }
  return c.html(await linesPanel(form.view==='all'?'all':'sale',filters,'manager',actor,
    'Сформирована ведомость № '+number+' · строк '+ids.length+'. Проверьте документ и передайте кладовщику.'));
}
