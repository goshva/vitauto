import type { Context } from 'hono';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool } from './db.ts';
import { actorOf, guard } from './auth.ts';
import { record } from './audit.ts';
import { Problem } from './problem.ts';
import { uuid } from './domain/uuid.ts';
import { canMove, stepAt } from './domain/step-move.ts';
import { checkAuthor, checkOrderAuthor } from './domain/document-rights.ts';
import { createWorkOrder } from './work-orders.ts';
import { recalcTotal } from './work-orders-parts.ts';

const input = z.object({
  version:z.number().int().positive(), confirmed:z.literal(true), carId:uuid,
  target:z.discriminatedUnion('kind',[
    z.object({kind:z.literal('existing'),id:uuid}),
    z.object({kind:z.literal('create')}),
  ]),
});

export function needsWorkOrder(process:string,step:number) {
  const nodes=stepAt(process,step)?.nodes ?? [];
  return nodes.includes('G1') || nodes.includes('G3') || !!canMove(process,step)?.nodes.includes('G3');
}

// Используем тот же ключ ГРЗ, что и при подборе автомобиля в карточке.
const plateKey=(field:string)=>`translate(regexp_replace(lower(${field}), '[[:space:]-]', '', 'g'),
  'abekmhopctyx','авекмнорстух')`;

async function context(db:PoolClient | typeof pool, id:string, lock=false) {
  const {rows:[line]}=await db.query(`select l.version,l.process_id,l.process_step,l.status,l.work_order_id,
      coalesce(l.customer_id,o.counterparty_id) customer,o.organization_id org,o.author_id,
      coalesce(l.car_id,sh.car_id) car,f.vehicle_plate plate,cp.name customer_name
    from line l join customer_order o on o.id=l.customer_order_id and o.deleted_at is null
    left join counterparty cp on cp.id=coalesce(l.customer_id,o.counterparty_id)
    left join shipment sh on sh.id=l.shipment_doc_id and sh.deleted_at is null
    left join line_fact f on f.id=l.id
    where l.id=$1 and not l.deleted and l.operation='sale'
      and (l.customer_id is null or o.counterparty_id is null or l.customer_id=o.counterparty_id)
    ${lock?'for update of l,o':''}`,[id]);
  if (!line || line.work_order_id || !needsWorkOrder(line.process_id,line.process_step)
      || stepAt(line.process_id,line.process_step)?.status!==line.status) return null;
  const {rows:cars}=await db.query(`select c.id,c.name,max(a.value_value) plate from car c
    left join car_attribute a on a.car_id=c.id and a.attr_kind='plate' and a.deleted_at is null
    where not c.inactive and c.deleted_at is null and (c.customer_id is null or c.customer_id=$3) and
      (c.id=$1 or ($1::uuid is null and ${plateKey('$2::text')}<>'' and ${plateKey('a.value_value')}=${plateKey('$2::text')}))
    group by c.id limit 2`,[line.car,line.plate,line.customer]);
  return {...line,vehicle:cars.length===1 ? cars[0] : null};
}

const eligible = `counterparty_id=$1 and car_id=$2 and organization_id=$3
  and status in ('new','in_work') and closed_at is null and deleted_at is null`;

export async function workOrderChoices(c:Context,id:string) {
  const actor=actorOf(c);
  if (!['admin','manager'].includes(actor.role)) return null;
  const line=await context(pool,id);
  if (!line) return null;
  const denied=checkOrderAuthor(actor,line.author_id);
  if (denied) return {hint:denied.message};
  if (!line.customer || !line.org) return {hint:'Проверьте заказчика и организацию в заказе.'};
  if (!line.vehicle) return {hint:'Выберите и привяжите автомобиль в данных этапа, чтобы найти заказ-наряд.'};
  const {rows}=await pool.query(`select id,number,to_char(date,'DD.MM.YYYY') as date,author_id
    from work_order where ${eligible} order by work_order.date desc,number`,[line.customer,line.vehicle.id,line.org]);
  return {customer:line.customer_name,carId:line.vehicle.id,car:[line.vehicle.name,line.vehicle.plate].filter(Boolean).join(' · '),
    orders:rows.filter(r=>!checkAuthor(actor,r.author_id)).map(({id,number,date})=>({id,number,date}))};
}

export async function bindWorkOrder(c:Context) {
  const actor=actorOf(c);
  const denied=guard(c,'work.create');
  if (denied) throw denied;
  if (!['admin','manager'].includes(actor.role)) throw new Problem(403,'forbidden','Нет права на привязку строки.');
  const id=uuid.safeParse(c.req.param('id'));
  const parsed=input.safeParse(await c.req.json().catch(()=>null));
  if (!id.success || !parsed.success) throw new Problem(400,'bad_request','Подтвердите привязку заказ-наряда.');
  const {version,carId,target}=parsed.data;
  const db=await pool.connect();
  try {
    await db.query('begin');
    const line=await context(db,id.data,true);
    if (!line || line.version!==version || line.vehicle?.id!==carId || !line.customer || !line.org)
      throw new Problem(409,'version_conflict','Данные строки изменились. Откройте карточку заново.');
    const forbidden=checkOrderAuthor(actor,line.author_id);
    if (forbidden) throw forbidden;
    let order;
    if (target.kind==='create') {
      order=await createWorkOrder(db,c,{carId,counterpartyId:line.customer,organizationId:line.org});
    } else {
      const {rows:[found]}=await db.query(`select id,number,author_id from work_order
        where ${eligible} and id=$4 for update`,[line.customer,carId,line.org,target.id]);
      if (!found) throw new Problem(409,'work_unavailable','Наряд закрыт или не подходит заказчику и автомобилю.');
      const block=checkAuthor(actor,found.author_id);
      if (block) throw block;
      order=found;
    }
    await db.query(`update line set work_order_id=$2,car_id=$3,version=version+1,updated_at=now() where id=$1`,
      [id.data,order.id,carId]);
    await recalcTotal(db,order.id);
    await db.query('update work_order set version=version+1,updated_at=now() where id=$1',[order.id]);
    await record(c,{entity:'line',entityId:id.data,action:'update',field:'work_order_id',newValue:order.id,
      details:{number:order.number,carId,created:target.kind==='create'}},db,{strict:true});
    await record(c,{entity:'work_order',entityId:order.id,action:'update',field:'part',newValue:id.data,
      details:{lineId:id.data}},db,{strict:true});
    await db.query('commit');
    return c.json({id:order.id,number:order.number});
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally { db.release(); }
}
