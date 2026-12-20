import type { Context } from 'hono';
import type { PoolClient } from 'pg';
import { pool } from './db.ts';
import { record } from './audit.ts';
import { readHolds,releaseLine } from './reservation-ledger.ts';
import { userIdOf } from './auth.ts';
import { reservedOf } from './stock-moves.ts';

// Погашенный резерв не блокирует повторный подбор. Физические движения блокируют.
export const noActiveMovements=(alias:'l'|'line')=>`not exists(
  select 1 from stock_move sm where sm.line_id=${alias}.id
  group by sm.nomenclature_id,sm.warehouse_id,sm.cell_id,sm.batch_id
  having bool_or(sm.kind not in ('reserve','unreserve'))
    or sum(case when sm.kind='reserve' then sm.quantity else -sm.quantity end)<>0)`;

// Пока не выбрана ячейка, показываем весь физический остаток артикула.
export const lineStock = (view:'base'|'v') =>
  `case when l.cell_id is null then coalesce((select sum(s.on_hand) from stock_balance s
    where s.nomenclature_id=l.nomenclature_id),0) else ${view}."stockQty" end as "stockQty"`;

export async function reserveZones(part:string) {
  return (await pool.query(`select z.id,z.name,sum(s.on_hand-s.reserved)::float8 as free
    from stock_balance s join storage_cell c on c.id=s.cell_id and c.warehouse_id=s.warehouse_id
    join warehouse_zone z on z.id=c.zone_id join warehouse w on w.id=c.warehouse_id
    where s.nomenclature_id=$1 and z.predefined and not z.inactive and z.deleted_at is null and not c.blocked
      and not c.inactive and c.deleted_at is null and not w.inactive and w.deleted_at is null
    group by z.id having sum(s.on_hand-s.reserved)>0 order by z.sort,z.id`,[part])).rows;
}

export async function reservationCard(id:string,user:string,admin:boolean) {
  const {rows:[l]}=await pool.query(`select l.nomenclature_id part,l.quantity,l.status,l.process_id,l.process_step,
    o.author_id,coalesce((select sum(s.on_hand-s.reserved) from stock_balance s
      where s.nomenclature_id=l.nomenclature_id),0)::float8 free
    from line l join customer_order o on o.id=l.customer_order_id join nomenclature n on n.id=l.nomenclature_id
    where l.id=$1 and l.operation='sale' and not l.deleted and n.kind='good' and l.quantity>0
      and l.supplier_order_id is null and l.receipt_id is null and l.shipment_doc_id is null
      and o.deleted_at is null and o.status not in ('closed','cancelled','refused')
      and not exists(select 1 from zone_task t where t.line_id=l.id and t.done_at is null)
      and (l.status='reserve' or (l.status='new' and (l.process_id is null or
        (l.process_id in ('happy','stock') and l.process_step=3)))
        or (l.status='ordered' and l.process_id='happy' and l.process_step=4))`,[id]);
  if (!l) return null;
  const holds=await readHolds(pool,l.part,id);
  const held=holds.reduce((n,h)=>n+Number(h.qty),0);
  const canEdit=admin || l.author_id===user;
  const canReserve=canEdit && !held && l.status==='new' && l.free>0;
  const owners=holds.length ? (await pool.query('select login from app_user where id=any($1::uuid[])',
    [holds.map(h=>h.owner)])).rows.map(r=>r.login) : [];
  return {held,owners,free:l.free,quantity:Number(l.quantity),canEdit,canReserve,
    canReturn:canEdit && !held && l.status==='ordered',
    canRelease:l.status==='reserve' && held>0 && holds.every(h=>h.owner===user),
    zones:canReserve ? await reserveZones(l.part):[]};
}

export async function logReserve(c:Context,db:PoolClient,id:string,before:number,after:number,comment:string) {
  const places=await db.query(`select m.kind,m.quantity,m.batch_id,c.code as cell,z.name as zone
    from stock_move m left join storage_cell c on c.id=m.cell_id left join warehouse_zone z on z.id=c.zone_id
    where m.line_id=$1 and m.kind in ('reserve','unreserve') and m.xmin=pg_current_xact_id()::text::xid`,[id]);
  const zones=[...new Set(places.rows.map(r=>r.zone).filter(Boolean))].join(', ');
  await record(c,{entity:'line',entityId:id,action:'update',field:'reserve_qty',oldValue:before,newValue:after,
    comment:comment+(zones?' · '+zones:''),details:{movements:places.rows}},db,{strict:true});
}

export async function releaseLogged(c:Context,db:PoolClient,part:string,id:string,reason:string) {
  const before=await reservedOf(db,id);
  if (!await releaseLine(db,part,id,userIdOf(c),reason)) return false;
  await logReserve(c,db,id,before,0,reason);
  return true;
}

export async function resetReleasedLine(db:PoolClient,id:string) {
  await db.query(`update line set status='new',version=version+1,updated_at=now(),
    warehouse_id=null,zone_id=null,cell_id=null,batch_id=null,
    process_id=case when process_id='stock' and process_step=4 then 'happy' else process_id end,
    process_step=case when process_id='stock' and process_step=4 then 3 else process_step end
    where id=$1 and status='reserve' and supplier_order_id is null and receipt_id is null and shipment_doc_id is null`,[id]);
}
