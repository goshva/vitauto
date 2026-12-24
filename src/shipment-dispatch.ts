import { roleOf } from './auth.ts';
import { commonPlan } from './domain/shipment-plan.ts';
import type { PoolClient } from 'pg';
import type { Context } from 'hono';
import { dispatchStep } from './domain/shipment-state.ts';
import { stepAt } from './domain/step-move.ts';
import { assertNoTransfer } from './zone-tasks.ts';
import { Problem } from './problem.ts';
import { saveStepEvidence } from './step-evidence.ts';
import { record } from './audit.ts';
import { notifyStatus } from './notices.ts';

export { dispatchStep } from './domain/shipment-state.ts';

export function needsHandoff(process:string|null,n:number|null) {
  return dispatchStep(process,n)==='M12' || !!(process && n && stepAt(process,n)?.nodes.includes('M11'));
}

// Вызывать под общей блокировкой shipment-number.
export async function nextShipmentNumber(db:PoolClient) {
  const {rows:[row]}=await db.query(`select (coalesce(max(substring(upper(trim(number))
    from '^ОТ-([0-9]+)$')::numeric),0)+1)::text as n from shipment`);
  return 'ОТ-'+row.n.padStart(4,'0');
}

// Вызывается после блокировки строк и общей блокировки shipment-number.
export async function resolveShipmentPlan(db: PoolClient, ids: string[], input: {
  date?: string; number?: string; attach?: boolean;
} = {}) {
  const { rows } = await db.query(`select planned_shipment_date::text as "plannedShipmentDate",
    planned_shipment_number as "plannedShipmentNumber" from line where id=any($1::uuid[])`, [ids]);
  const plan = commonPlan(rows);
  if (plan.conflict || (plan.date && input.date && plan.date !== input.date)
      || (plan.number && input.number && plan.number !== input.number))
    throw new Problem(409,'shipment_plan_conflict','Даты или номера отгрузки расходятся. Согласуйте реквизиты или разделите строки.');
  const number = plan.number || input.number || await nextShipmentNumber(db);
  if (!input.attach) {
    const duplicate = await db.query('select 1 from shipment where deleted_at is null and lower(trim(number))=lower($1)',[number]);
    if (duplicate.rowCount) throw new Problem(409,'duplicate_number','Такой номер уже есть. Выберите существующую ведомость или укажите другой номер.');
  }
  return { number, date: plan.date ?? input.date };
}

export async function createShipmentDraft(db:PoolClient,lineId:string,number:string,date:string,actor:string|null) {
  const {rows:[created]}=await db.query(`insert into shipment
    (number,date,status,operation,counterparty_id,customer_order_id,organization_id,contract_id,warehouse_id,author_id)
    select $2,$3::date,'new','sale',l.customer_id,l.customer_order_id,o.organization_id,l.contract_id,l.warehouse_id,$4
    from line l left join customer_order o on o.id=l.customer_order_id where l.id=$1 returning id`,
    [lineId,number,date,actor]);
  return created.id as string;
}

// Для общей ведомости проверяем адресный резерв и подтверждение последнего перемещения.
export async function readyForDraft(db:Pick<PoolClient,'query'>,ids:string[]) {
  const {rows}=await db.query(`select l.id from line l
    join storage_cell c on c.id=l.cell_id join warehouse_zone z on z.id=c.zone_id and z.code='SHP'
    join stock_balance b on b.nomenclature_id=l.nomenclature_id and b.warehouse_id=l.warehouse_id
      and b.cell_id=l.cell_id and b.batch_id is not distinct from l.batch_id
    join nomenclature n on n.id=l.nomenclature_id and n.kind='good' and n.deleted_at is null
    where l.id=any($1::uuid[]) and not l.deleted and l.operation='sale' and l.status='ready_to_ship'
      and l.shipment_doc_id is null and l.quantity>0 and b.on_hand>=b.reserved and b.reserved>=l.quantity
      and not exists(select 1 from zone_task t where t.line_id=l.id and t.done_at is null)
      and exists(select 1 from zone_task t where t.line_id=l.id and t.process_id=l.process_id
        and t.process_step=l.process_step and t.done_at is not null and t.done_by is not null
        and t.quantity=l.quantity and t.target_cell=l.cell_id and t.warehouse_id=l.warehouse_id
        and t.nomenclature_id=l.nomenclature_id and t.batch_id is not distinct from l.batch_id)
      and not exists(select 1 from stock_move m where m.line_id=l.id and m.kind='expense')
      and l.quantity=(select sum(case m.kind when 'reserve' then m.quantity else -m.quantity end)
        from stock_move m where m.line_id=l.id and m.kind in ('reserve','unreserve')
        and m.nomenclature_id=l.nomenclature_id and m.warehouse_id=l.warehouse_id
        and m.cell_id=l.cell_id and m.batch_id is not distinct from l.batch_id)`,[ids]);
  return new Set<string>(rows.map(r=>r.id));
}

// Строки ведомости уже заблокированы. Проверяем именно их, независимо от отметок UI.
export async function checkDispatch(db:PoolClient,ids:string[],stage:'M12'|'K5') {
  await assertNoTransfer(db,ids);
  const {rows}=await db.query(`select l.id,l.status,l.operation,l.process_id,l.process_step,l.quantity,
    n.id as item,l.cell_id,z.code as zone,
    exists(select 1 from stock_move m where m.line_id=l.id and m.kind='expense') as issued
    from line l left join nomenclature n on n.id=l.nomenclature_id and n.kind='good' and n.deleted_at is null
    left join storage_cell c on c.id=l.cell_id left join warehouse_zone z on z.id=c.zone_id
    where l.id=any($1::uuid[]) and not l.deleted`,[ids]);
  if (!ids.length || rows.length!==ids.length || rows.some(l=>
      dispatchStep(l.process_id,l.process_step)!==stage || l.status!=='ready_to_ship' ||
      l.operation!=='sale' || !l.item || !(Number(l.quantity)>0) || l.issued ||
      (l.cell_id && l.zone!=='SHP')))
    throw new Problem(409,'not_ready','Проверьте состав ведомости, этап '+stage+' и перемещение в зону отгрузки.');
}

export async function completeDispatch(c:Context,db:PoolClient,shipment:string,actor:string,
  lines:{id:string;process_id:string;process_step:number}[]) {
  for (const l of lines) {
    const next=stepAt(l.process_id,l.process_step+1);
    if (!next?.nodes.includes('N2a')) throw new Problem(409,'route_changed','Проверьте маршрут отгрузки.');
    const evidence=await saveStepEvidence(db,l.id,l.process_id,l.process_step,['K5'],actor,{shipment});
    await db.query('update line set process_step=$2 where id=$1',[l.id,next.n]);
    await record(c,{entity:'line',entityId:l.id,action:'step',field:'process_step',
      comment:roleOf(c)==='admin'?'Администратор подтвердил выдачу и списание товара на K5.':undefined,
      oldValue:l.process_step,newValue:next.n,details:{process:l.process_id,nodes:['K5'],shipment,
        fromStatus:'ready_to_ship',toStatus:'shipped',confirmed:true,evidence}},db,{strict:true});
    await notifyStatus(l.id,'shipped',null,db,roleOf(c));
  }
}
