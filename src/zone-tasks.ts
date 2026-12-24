import type { PoolClient } from 'pg';
import type { Context } from 'hono';
import { warehouseZone } from './domain/warehouse-zone.ts';
import { stepAt } from './domain/step-move.ts';
import { Problem } from './problem.ts';
import { record } from './audit.ts';
import { lockNomenclatures } from './stock-moves.ts';
import { pool } from './db.ts';
import {mixedLink} from './mixed-receipt.ts';

export const pendingMessage = 'Сначала кладовщик должен подтвердить перемещение товара в карточке строки.';

export async function assertNoTransfer(db: PoolClient, ids:string[]) {
  if ((await db.query('select 1 from zone_task where line_id=any($1::uuid[]) and done_at is null limit 1',[ids])).rowCount)
    throw new Problem(409,'transfer_pending',pendingMessage);
}

// Только узлы, на которых товар ещё на складе. K5, P3 и закрытие не создают повторный расход.
const physical = new Set(['M3','K1','K2','M8','M9','K3','M11','M12','G3','M10','K6','M16','M19','A1','A2']);

export async function scheduleTransfer(c:Context,db:PoolClient,id:string,route:string,step:number,only?:string[]) {
  const created=await createTransfer(db,id,route,step,only);
  if (!created) return;
  const {task,target,node,quantity,source}=created;
  await record(c,{entity:'line',entityId:id,action:'create',field:'zone_task',newValue:target.name+' · '+target.code,
    comment:'Задание кладовщику на перемещение',details:{task:task.id,node,quantity,source}},
    db,{strict:true});
  return task.id as string;
}

export async function createTransfer(db:PoolClient,id:string,route:string,step:number,only?:string[]) {
  const node=stepAt(route,step)?.nodes[0];
  if (!node || !physical.has(node) || (only && !only.includes(node))) return;
  // На K1 ожидаем внешнюю поставку. Уже зарезервированное остаётся на месте.
  if (route==='mixed_order' && node==='K1') return;
  const {rows:[l]}=await db.query(`select l.*,n.name,(select quantity from return_item ri where ri.return_id=l.return_id and ri.line_id=l.id) return_qty from line l join nomenclature n on n.id=l.nomenclature_id
    where l.id=$1 and l.quantity>0 and n.kind='good' and not l.deleted`,[id]);
  if (!l || ['closed','cancelled','refused','shipped'].includes(l.status)) return;
  if (node==='K6' && route!=='return_mgr' && !(await db.query(
    "select 1 from stock_move where line_id=$1 and kind='return' limit 1",[id])).rowCount) return;
  await lockNomenclatures(db,[l.nomenclature_id]);
  let placement;
  if(route==='mixed_order' && (node==='K2'||node==='M8')) {
    const {rows:[purchase]}=await db.query(`select b.quantity,b.id from line l join line b on ${mixedLink}
      where l.id=$1 and b.receipt_id=l.receipt_id`,[id]);
    if(purchase && node==='M8') return;
    if(purchase && Number(purchase.quantity)<Number(l.quantity)) {
      const {rows:[cell]}=await db.query(`select cell_id from stock_move where line_id=$1 and nomenclature_id=$2
        and warehouse_id=$3 and batch_id is not distinct from $4 and kind in ('reserve','unreserve')
        group by cell_id having sum(case kind when 'reserve' then quantity else -quantity end)=$5::numeric-$6::numeric`,
        [id,l.nomenclature_id,l.warehouse_id,l.batch_id,l.quantity,purchase.quantity]);
      if(!cell?.cell_id) throw new Problem(409,'mixed_reserve','Сверьте адрес и партию складского резерва.');
      placement={cell:cell.cell_id,quantity:purchase.quantity};
    }
  }
  // Фактический приход бывает на закупочной строке. Резерв M3 может быть без адреса.
  const {rows:[source]}=await db.query(`
    with related as (
      select m.* from stock_move m where m.nomenclature_id=$2 and (m.line_id=$1 or m.line_id in
        (select id from line where parent_line_id=$1 and operation='purchase' and not deleted))
    ), locations as (
      select warehouse_id,cell_id,batch_id,
        sum(case when kind in ('receipt','return','transfer_in') then quantity
          when kind in ('expense','write_off','transfer_out') then -quantity else 0 end) as owned,
        sum(case when kind='reserve' then quantity when kind='unreserve' then -quantity else 0 end) as held
      from related group by 1,2,3
    )
    select b.*,c.zone_id,z.code as zone from stock_balance b
    left join storage_cell c on c.id=b.cell_id
    left join warehouse_zone z on z.id=c.zone_id
    left join locations a on a.warehouse_id=b.warehouse_id and a.cell_id is not distinct from b.cell_id
      and a.batch_id is not distinct from b.batch_id
    where b.nomenclature_id=$2 and b.warehouse_id is not null
      and ($3::uuid is null or b.warehouse_id=$3) and ($4::uuid is null or b.batch_id=$4)
      and (b.cell_id is null or (not c.blocked and c.deleted_at is null))
      and ($5::uuid is null or b.cell_id=$5)
      and (a.held>0 or a.owned>0 or (b.cell_id=$5 and b.on_hand>0) or
        ($5::uuid is null and b.on_hand>0 and exists(select 1 from locations where held>0 and warehouse_id is null)))
    order by (coalesce(a.held,0)>0) desc,(b.cell_id=$5) desc nulls last,
      (coalesce(a.owned,0)>0) desc,b.on_hand-b.reserved desc,b.cell_id,b.batch_id limit 1`,
    [id,l.nomenclature_id,l.warehouse_id,l.batch_id,l.cell_id]);
  if (!source) return;
  const zone=placement?'ASM':warehouseZone(route,step,l.name,node==='K2');
  if (source.zone===zone) return;
  const {rows:[target]}=await db.query(`select c.id,c.zone_id,c.code,z.name from storage_cell c
    join warehouse_zone z on z.id=c.zone_id where z.code=$1 and c.warehouse_id=$2
      and ($3::uuid is null or c.id=$3)
      and not c.inactive and not z.inactive and not c.blocked and c.deleted_at is null and z.deleted_at is null order by c.code,c.id limit 1`,
    [zone,source.warehouse_id,placement?.cell]);
  if (!target) throw new Problem(409,'missing_cell','Нет доступной ячейки в зоне '+zone+'.');
  const {rows:[task]}=await db.query(`insert into zone_task
    (line_id,process_id,process_step,nomenclature_id,quantity,warehouse_id,batch_id,source_cell,target_cell,target_zone)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
    [id,route,step,l.nomenclature_id,placement?.quantity??l.return_qty??l.quantity,source.warehouse_id,source.batch_id,source.cell_id,target.id,target.zone_id]);
  return {task,target,node,quantity:placement?.quantity??l.return_qty??l.quantity,source:source.cell_id};
}

export function adminTransferStage(task:{process_id:string;process_step:number}) {
  return stepAt(task.process_id,task.process_step)?.nodes.find(node=>['K2','M9','M11','M12'].includes(node));
}

export async function transferCard(id:string,actor:string|null,role:string) {
  if (!['storekeeper','admin','manager','mechanic'].includes(role)) return null;
  const {rows:[task]}=await pool.query(`
    select t.id,t.process_id,t.process_step,t.quantity,n.name,n.article,b.name as batch,w.name as warehouse,
      concat_ws(' · ',sz.name,coalesce(s.code,'Без ячейки')) as source,
      concat_ws(' · ',dz.name,d.code) as destination,t.seen_at,t.done_at,t.seen_by,
      coalesce(sb.on_hand,0) as balance,coalesce(sb.reserved,0) as reserved,
      (select coalesce(sum(case kind when 'reserve' then quantity when 'unreserve' then -quantity else 0 end),0)
       from stock_move where line_id=t.line_id and nomenclature_id=t.nomenclature_id) as held
    from zone_task t join nomenclature n on n.id=t.nomenclature_id
    join warehouse w on w.id=t.warehouse_id left join batch b on b.id=t.batch_id
    left join storage_cell s on s.id=t.source_cell left join warehouse_zone sz on sz.id=s.zone_id
    join storage_cell d on d.id=t.target_cell join warehouse_zone dz on dz.id=t.target_zone
    left join stock_balance sb on sb.nomenclature_id=t.nomenclature_id and sb.warehouse_id=t.warehouse_id
       and sb.cell_id is not distinct from t.source_cell and sb.batch_id is not distinct from t.batch_id
    where t.line_id=$1 order by t.created_at desc limit 1`,[id]);
  if (!task) return null;
  const adminPlacement = role==='admin' && adminTransferStage(task);
  return {...task,adminPlacement,canAct:!!actor && (role==='storekeeper' || !!adminPlacement)
    && (!task.seen_by || task.seen_by===actor)};
}
