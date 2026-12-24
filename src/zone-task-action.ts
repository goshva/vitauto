import {adminTransferStage} from './zone-tasks.ts';
import {activeHolds} from './reservation-ledger.ts';
import {reservedOf} from './stock-moves.ts';
import {logReserve} from './line-reservation.ts';
import type { Context } from 'hono';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { uuid } from './domain/uuid.ts';
import { userIdOf,roleOf } from './auth.ts';
import { pool } from './db.ts';
import { Problem,problemResponse } from './problem.ts';
import { record } from './audit.ts';
import { addMove,lockNomenclatures } from './stock-moves.ts';
import { stepAt } from './domain/step-move.ts';
import {mixedLink} from './mixed-receipt.ts';

const input=z.object({taskId:uuid,version:z.number().int(),action:z.enum(['seen','done']),confirmed:z.literal(true)});
type Transfer = {
  process_id:string; process_step:number;
  id:string; line_id:string; nomenclature_id:string; warehouse_id:string; source_cell:string|null;
  target_cell:string; target_zone:string; batch_id:string|null; quantity:string;
  seen_by:string|null; done_at:Date|null; valid:boolean; demand:string;
};

async function execute(db:PoolClient,t:Transfer,actor:string) {
  await lockNomenclatures(db,[t.nomenclature_id]);
  const cells=await db.query(`select c.id from storage_cell c join warehouse_zone z on z.id=c.zone_id
    where c.warehouse_id=$1 and (c.id=$2 or (c.id=$3 and c.zone_id=$4))
    and not c.blocked and c.deleted_at is null and z.deleted_at is null order by c.id for share of c,z`,
    [t.warehouse_id,t.source_cell,t.target_cell,t.target_zone]);
  if (cells.rowCount!==(t.source_cell ? 2 : 1))
    throw new Problem(409,'invalid_cell','Ячейка недоступна или её зона изменилась. Проверьте склад.');
  // Переносим только собственный резерв. Резерв без адреса снимается там, где он был записан.
  const args=[t.line_id,t.nomenclature_id,t.warehouse_id,t.source_cell,t.batch_id,t.quantity];
  const {rows:[q]}=await db.query(`with holds as (
      select warehouse_id,cell_id,batch_id,
        sum(case kind when 'reserve' then quantity else -quantity end) as qty,
        (array_agg(author_id order by created_at desc) filter(where kind='reserve'))[1] as owner
      from stock_move where line_id=$1 and nomenclature_id=$2 and kind in ('reserve','unreserve')
      group by 1,2,3
    ), totals as (
      select coalesce(sum(qty),0) as held,
        coalesce(sum(qty) filter(where warehouse_id=$3 and cell_id is not distinct from $4::uuid
          and batch_id is not distinct from $5::uuid),0) as local_qty,
        coalesce(sum(qty) filter(where warehouse_id is null and cell_id is null and batch_id is null),0) as loose,
        (array_agg(owner) filter(where qty>0))[1] as owner
      from holds
    ) select held,local_qty,loose,owner,
      (b.on_hand-b.reserved+local_qty >= $6::numeric and b.reserved>=local_qty
       and b.on_hand >= $6 and b.reserved>=0) as enough,
      -- Перенос полного адресного резерва не расходует свободный остаток других партий.
      (local_qty=$6::numeric or
        (select sum(on_hand-reserved)+local_qty+loose >= $6 from stock_balance where nomenclature_id=$2)) as global_ok
    from totals left join stock_balance b on b.nomenclature_id=$2 and b.warehouse_id=$3
     and b.cell_id is not distinct from $4 and b.batch_id is not distinct from $5`,args);
  const local=Number(q.local_qty),loose=Number(q.loose),held=Number(q.held);
  const split=Number(t.demand)>Number(t.quantity);
  if (split) {
    const dest=await db.query(`select 1 from stock_move where line_id=$1 and nomenclature_id=$2
      and warehouse_id=$3 and cell_id=$4 and batch_id is not distinct from $5 and kind in ('reserve','unreserve')
      having sum(case kind when 'reserve' then quantity else -quantity end)=$6::numeric-$7::numeric`,
      [t.line_id,t.nomenclature_id,t.warehouse_id,t.target_cell,t.batch_id,t.demand,t.quantity]);
    if (!dest.rowCount || local || loose || Math.abs(held+Number(t.quantity)-Number(t.demand))>0.0001)
      throw new Problem(409,'reserve_changed','Изменился резерв складской части. Проверьте ячейку назначения.');
  } else if (local<0 || loose<0 || Math.abs(local+loose-held)>0.0001 || held>Number(t.quantity))
    throw new Problem(409,'reserve_changed','Резерв распределён по другим партиям или превышает количество. Сверьте резерв строки.');
  if (!q.enough)
    throw new Problem(409,'shortage','Недостаточно товара в исходной ячейке с учётом чужих резервов. Перемещение не проведено.');
  if (!q.global_ok)
    throw new Problem(409,'shortage','Недостаточно свободного остатка по артикулу с учётом резервов во всех партиях. Перемещение не проведено.');
  if(held) {
    const holds=await activeHolds(db,t.nomenclature_id,t.line_id);
    const owners=new Set(holds.map(row=>row.owner));
    if(owners.size!==1 || !holds[0]?.owner) throw new Problem(409,'reserve_owner','Не определён единственный владелец резерва.');
    q.owner=holds[0].owner;
  }
  const base={nomenclatureId:t.nomenclature_id,lineId:t.line_id,comment:'Перемещение '+t.id,authorId:actor};
  const source={...base,warehouseId:t.warehouse_id,batchId:t.batch_id,cellId:t.source_cell};
  const destination={...source,cellId:t.target_cell};
  // W1-04: адресный резерв переносится вместе с владельцем (q.owner — автор reserve-
  // движения, не автор заказа). Без владельца (исторический резерв) — отказ без
  // перемещения: снимать «по товару» запрещено (ТЗ). Чужой резерв владелец не двигает.
  if (local) {
    if (!q.owner) throw new Problem(409,'reserve_owner','Резерв строки без владельца: перемещение не проводит кладовщик. Снимите резерв владельцем.');
    await addMove(db,{...source,kind:'unreserve',quantity:q.local_qty});
  }
  if (loose) {
    if (!q.owner) throw new Problem(409,'reserve_owner','Безадресный резерв строки без владельца: перемещение не проводит кладовщик.');
    await addMove(db,{...base,kind:'unreserve',quantity:q.loose});
  }
  await addMove(db,{...source,kind:'transfer_out',quantity:t.quantity});
  await addMove(db,{...destination,kind:'transfer_in',quantity:t.quantity});
  if (held && !split) await addMove(db,{...destination,kind:'reserve',quantity:q.held,authorId:q.owner});
  else if (['happy','mixed_order'].includes(t.process_id) && stepAt(t.process_id,t.process_step)?.nodes.includes('K2')) {
    const posted=await db.query(`select 1 from line l join receipt r on r.id=l.receipt_id
      where l.id=$1 and l.operation='sale' and r.posted and r.deleted_at is null`,[t.line_id]);
    if (posted.rowCount) await addMove(db,{...destination,kind:'reserve',quantity:t.quantity,authorId:split?q.owner:actor});
  }
  await db.query(`update line set warehouse_id=$2,cell_id=$3,zone_id=$4,batch_id=$5,
    version=version+1,updated_at=now() where id=$1`,[t.line_id,t.warehouse_id,t.target_cell,t.target_zone,t.batch_id]);
  if(t.process_id==='mixed_order' && t.process_step===10)
    await db.query(`update line b set cell_id=l.cell_id,zone_id=l.zone_id,version=b.version+1,updated_at=now()
      from line l where l.id=$1 and ${mixedLink} and b.receipt_id=l.receipt_id`,[t.line_id]);
}

export async function transferAction(c:Context) {
  const actor=userIdOf(c);
  if (!actor || !['storekeeper','admin'].includes(roleOf(c)))
    return problemResponse(c,new Problem(403,'keeper_only','Перемещение подтверждает кладовщик.'));
  const id=uuid.safeParse(c.req.param('id'));
  const parsed=input.safeParse(await c.req.json().catch(()=>null));
  if (!id.success || !parsed.success)
    return problemResponse(c,new Problem(400,'bad_request','Подтвердите действие в карточке задания.'));
  const {action}=parsed.data;
  const db=await pool.connect();
  try {
    await db.query('begin');
    await applyTransfer(db,c,actor,id.data,parsed.data);
    await db.query('commit');
    return c.json({action});
  } catch(e) {
    await db.query('rollback');
    if(e instanceof Problem) return problemResponse(c,e);
    throw e;
  } finally {db.release();}
}

export async function applyTransfer(db:PoolClient,c:Context,actor:string,lineId:string,
  {taskId,version,action}:Pick<z.infer<typeof input>,"taskId"|"version"|"action">) {
  await db.query('select id from line where id=$1 for update',[lineId]);
  const {rows:[t]}=await db.query<Transfer>(`select t.*,coalesce(ri.quantity,l.quantity) demand,(not l.deleted and l.version=$3 and
    l.process_id=t.process_id and l.process_step=t.process_step and l.nomenclature_id=t.nomenclature_id
    and not (l.process_id='mixed_order' and l.process_step=9)
    and (case when l.process_id='mixed_order' and l.process_step=10 then
      coalesce((select b.quantity from line b where ${mixedLink} and b.receipt_id=l.receipt_id limit 1),l.quantity)
      else coalesce(ri.quantity,l.quantity) end)=t.quantity and (l.cell_id is null or l.cell_id=t.source_cell)
    and (l.batch_id is null or l.batch_id=t.batch_id) and (l.warehouse_id is null or l.warehouse_id=t.warehouse_id)
    and l.status not in ('closed','cancelled','refused','shipped')) as valid
    from zone_task t join line l on l.id=t.line_id left join return_item ri on ri.return_id=l.return_id and ri.line_id=l.id where t.id=$1 and t.line_id=$2 for update of t`,
    [taskId,lineId,version]);
  if (!t?.valid || t.done_at) throw new Problem(409,'task_changed','Задание или строка изменились. Обновите карточку.');
  const admin=roleOf(c)==='admin';
  const stage=adminTransferStage(t);
  if (admin && !stage)
    throw new Problem(403,'keeper_only','Администратор может подтвердить только размещение на K2 или перемещение на M9, M11 и M12.');
  if (action==='seen') {
    if (t.seen_by) throw new Problem(409,'already_seen','Задание уже принято кладовщиком.');
    await db.query('update zone_task set seen_by=$2,seen_at=now() where id=$1',[taskId,actor]);
  } else {
    if (t.seen_by!==actor) throw new Problem(409,'not_seen','Выполнить задание может сотрудник, подтвердивший просмотр.');
    await db.query('update zone_task set done_by=$2,done_at=now() where id=$1',[taskId,actor]);
    const before=await reservedOf(db,t.line_id);
    await execute(db,t,actor);
    const after=await reservedOf(db,t.line_id);
    if(before || after)await logReserve(c,db,t.line_id,before,after,'Перемещение товара в резерве');
  }
  const operation=stage==='K2'?'размещение':'перемещение';
  await record(c,{entity:'line',entityId:t.line_id,action:'update',field:'zone_task',
    comment:admin ? `Администратор ${action==='seen'?'принял задание на':'подтвердил'} ${operation} ${stage}.` : undefined,
    newValue:action==='seen'?'Просмотрено':'Выполнено',
    details:{taskId,source:t.source_cell,destination:t.target_cell,quantity:t.quantity,batch:t.batch_id}},
    db,{strict:true});
}
