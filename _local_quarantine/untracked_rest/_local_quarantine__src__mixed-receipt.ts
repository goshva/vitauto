import type {PoolClient} from 'pg';
import type {Context} from 'hono';
import {record} from './audit.ts';
import {Problem} from './problem.ts';

// В старых смешанных заказах продажа охватывает весь спрос, дочерняя закупка — только дефицит.
// После разделения на M2 закупочная часть сама является отдельной продажей без дочерней закупки.
export const mixedLink = `b.parent_line_id=l.id and b.operation='purchase' and not b.deleted
  and b.supplier_order_id=l.supplier_order_id and b.nomenclature_id=l.nomenclature_id
  and b.status not in ('cancelled','refused')`;
export const linkedPurchase = `l.process_id='mixed_order' and l.operation='purchase'
  and l.process_step between 8 and 11 and exists(select 1 from line p where p.id=l.parent_line_id
    and p.process_id=l.process_id and p.operation='sale' and not p.deleted
    and p.supplier_order_id=l.supplier_order_id and p.nomenclature_id=l.nomenclature_id)`;

export const mixedSupply = `left join lateral (
  select count(*)::int parts, sum(b.quantity) qty,
    bool_and(b.process_id=l.process_id and b.process_step=l.process_step and b.quantity>0
      and b.supplier_id=l.supplier_id and b.receipt_id is not distinct from l.receipt_id
      and b.status=l.status) synced
  from line b where ${mixedLink}
    and l.process_id='mixed_order' and l.operation='sale' and l.process_step between 8 and 12
) supply on true`;

export function supplyError(f:{parts?:number|string|null,synced?:boolean|string|null,buy?:string|null,
    qty?:string|null,held?:string|null,posted?:string|boolean|null}) {
  if (Number(f.parts)>1 || (Number(f.parts)===1 && String(f.synced)!=='true'))
    return 'Сверьте закупочную строку, этап и документ поставки с продажей.';
  if (String(f.posted)!=='true' && (!(Number(f.buy)>0) ||
      Math.abs(Number(f.qty)-Number(f.held)-Number(f.buy))>0.0001))
    return 'Сумма резерва и ожидаемой поставки не совпадает с количеством продажи.';
  return null;
}

// До уведомления о приходе связанная закупка следует за продажей в той же транзакции.
export async function syncPurchase(db:PoolClient,c:Context,id:string,from:number,to:number) {
  const {rows}=await db.query(`update line b set process_step=l.process_step,status=l.status,
    receipt_id=l.receipt_id,warehouse_id=l.warehouse_id,cell_id=l.cell_id,zone_id=l.zone_id,
    batch_id=l.batch_id,version=b.version+1,updated_at=now()
    from line l where l.id=$1 and ${mixedLink} and b.process_id='mixed_order'
    and b.process_step=$2 and l.process_step=$3 returning b.id,b.quantity,b.receipt_id`,[id,from,to]);
  if(rows.length!==1) throw new Problem(409,'mixed_pair','Состав закупки изменился. Обновите карточку.');
  const b=rows[0];
  await record(c,{entity:'line',entityId:b.id,action:'step',field:'process_step',oldValue:from,newValue:to,
    details:{process:'mixed_order',sale:id,quantity:b.quantity,receipt:b.receipt_id,automatic:true}},db,{strict:true});
}
