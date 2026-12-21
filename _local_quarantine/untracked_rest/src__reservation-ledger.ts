import type { PoolClient } from 'pg';
import { Problem } from './problem.ts';
import { addMove, lockNomenclatures } from './stock-moves.ts';

type Place = { warehouseId:string|null; cellId:string|null; batchId:string|null };
type Held = Place & { lineId:string|null; owner:string|null; qty:string };
const location = 'warehouse_id as "warehouseId", cell_id as "cellId", batch_id as "batchId"';

// Callers hold the product lock. Keep quantities in thousandths across lots.
export async function allocate(db:PoolClient, nomenclatureId:string, lineId:string,
  quantity:number, authorId:string|null, kind:'reserve'|'expense', comment:string, cells?:string[]) {
  const places = await db.query<Place & {free:string}>(`
    select ${location},on_hand-reserved as free from stock_balance
    where nomenclature_id=$1 and on_hand>reserved
      and ($2::uuid[] is null or (cell_id=any($2) and exists (select 1 from storage_cell c where c.id=stock_balance.cell_id and c.warehouse_id=stock_balance.warehouse_id)))
    order by free desc,warehouse_id,cell_id,batch_id`,[nomenclatureId,cells??null]);
  const used:Place[]=[];
  let left = Math.round(quantity*1000);
  for (const p of places.rows) {
    const take = Math.min(left,Math.round(Number(p.free)*1000));
    if (take>0) await addMove(db,{...p,kind,nomenclatureId,lineId,quantity:take/1000,authorId,comment});
    if(take>0) used.push(p);
    left-=take;
    if (!left) return used;
  }
  if (left) throw new Problem(409,'stock_changed','Недостаточно товара в доступных партиях.');
  return used;
}

// Only movements since the last zero balance can own an active reservation.
// Technical transfers and shipments have their own actors, distinct from owners.
export async function activeHolds(db:PoolClient, nomenclatureId:string, lineId?:string) {
  await lockNomenclatures(db,[nomenclatureId]);
  return readHolds(db,nomenclatureId,lineId);
}

// Для отображения. Перед записью activeHolds заново читает остатки под блокировкой.
export async function readHolds(db:Pick<PoolClient,'query'>,nomenclatureId:string,lineId?:string){
  const {rows}=await db.query<Held>(`
    with moves as (
      select *,case when kind='reserve' then quantity else -quantity end delta
      from stock_move where nomenclature_id=$1 and kind in ('reserve','unreserve')
        and ($2::uuid is null or line_id=$2)
    ), balances as (
      select *,sum(delta) over (partition by line_id,warehouse_id,cell_id,batch_id
        order by created_at,id rows unbounded preceding) as balance from moves
    ), epochs as (
      select *,count(*) filter(where balance=0) over (partition by line_id,warehouse_id,cell_id,batch_id
        order by created_at,id rows unbounded preceding) as epoch from balances
    ), latest as (
      select *,max(epoch) over (partition by line_id,warehouse_id,cell_id,batch_id) as last_epoch from epochs
    )
    select ${location},line_id as "lineId",sum(delta)::text qty,
      case when count(distinct coalesce(author_id::text,'')) filter(where kind='reserve' and epoch=last_epoch)=1
      then min(author_id::text) filter(where kind='reserve' and epoch=last_epoch) end as owner
    from latest group by line_id,warehouse_id,cell_id,batch_id having sum(delta)>0`,
    [nomenclatureId,lineId??null]);
  return rows;
}

export function requireOwner(h:Held,actor:string|null) {
  if (!h.owner) throw new Problem(409,'reserve_ambiguous','Не удалось однозначно определить владельца резерва.');
  if (h.owner!==actor) throw new Problem(403,'reserve_owner','Снять резерв может только сотрудник, который его поставил.');
}

export async function releaseLine(db:PoolClient,nomenclatureId:string,lineId:string,actor:string|null,comment:string) {
  const holds=await activeHolds(db,nomenclatureId,lineId);
  for (const h of holds) requireOwner(h,actor);
  for (const h of holds) await addMove(db,{...h,nomenclatureId,kind:'unreserve',quantity:h.qty,authorId:actor,comment});
  return holds.length>0;
}
