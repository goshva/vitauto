import type { PoolClient } from 'pg';
import type { Context } from 'hono';
import { Problem } from './problem.ts';
import { record } from './audit.ts';
import { userIdOf } from './auth.ts';
import { addMove,lockNomenclatures } from './stock-moves.ts';
import { nextReturn } from './return-items.ts';

// Движение приёмки смешанного заказа записывается на строку закупки.
// Для обеих карточек используем один и тот же источник и один лимит.
export const receiptReturnSql=`select x.id,r.id as receipt_id,x.version,x.status,x.nomenclature_id,x.warehouse_id,x.cell_id,x.batch_id,
  so.id as purchase,so.counterparty_id as supplier,cp.name,so.number,r.number as receipt,
  active.id as request,active.number as document,active.status as state,active.quantity,
  coalesce(sent.qty,0) as sent,
  case when r.posted and r.deleted_at is null and so.deleted_at is null and so.status<>'cancelled'
    and r.counterparty_id=so.counterparty_id and (x.supplier_id is null or x.supplier_id=so.counterparty_id)
    and x.status not in ('shipped','cancelled','refused','closed') and x.return_id is null
    and not exists(select 1 from zone_task t where t.line_id in (x.id,sale.id) and t.done_at is null)
    and not exists(select 1 from stock_move m where m.line_id in (x.id,sale.id) and m.kind='expense')
    and not exists(select 1 from shipment sh where sh.id in (x.shipment_doc_id,sale.shipment_doc_id)
      and sh.deleted_at is null and sh.status not in ('new','cancelled'))
    and (sale.id is null or (not sale.deleted and sale.return_id is null and sale.status not in ('shipped','closed')))
    then greatest(0,least(moves.net,x.quantity-coalesce(sent.qty,0),coalesce(b.on_hand-b.reserved,0)))
    else 0 end as available
  from line x
  join line_receipt_fact received on received.line_id=x.id
  join receipt r on r.id=received.receipt_id
  join supplier_order so on so.id=x.supplier_order_id
  join counterparty cp on cp.id=so.counterparty_id
  left join line sale on x.operation='purchase' and sale.id=x.parent_line_id and sale.operation='sale'
  left join stock_balance b on b.nomenclature_id=x.nomenclature_id and b.warehouse_id is not distinct from x.warehouse_id
    and b.cell_id is not distinct from x.cell_id and b.batch_id is not distinct from x.batch_id
  cross join lateral (select sum(case when m.kind='receipt' then m.quantity else -m.quantity end) net
    from stock_move m where m.line_id=x.id and m.nomenclature_id=x.nomenclature_id
    and m.kind in ('receipt','write_off') and m.batch_id is not distinct from x.batch_id
    having count(*) filter(where m.kind='receipt')>0) moves
  left join lateral (select d.id,d.number,d.status,i.quantity from return_item i join return_order d on d.id=i.return_id
    where i.line_id=x.id and d.kind='supplier' and d.source_return_id is null and d.deleted_at is null
      and d.status<>'closed' order by d.created_at desc limit 1) active on true
  left join lateral (select sum(i.quantity) qty from return_item i join return_order d on d.id=i.return_id
    where i.line_id=x.id and d.kind='supplier' and d.source_return_id is null and i.issued_at is not null
      and d.deleted_at is null) sent on true
  where not x.deleted and (x.id=l.id or (x.operation='purchase' and x.parent_line_id=l.id
    and l.operation='sale' and r.id=l.receipt_id and x.nomenclature_id=l.nomenclature_id))`;

async function lockedStock(db:PoolClient,id:string){
  const {rows}=await db.query(`select id,nomenclature_id from line where id=$1 or id=(
    select parent_line_id from line where id=$1 and operation='purchase') order by id for update`,[id]);
  const part=rows.find(x=>x.id===id)?.nomenclature_id;
  if(!part)throw new Problem(409,'no_receipt','Строка приёмки не найдена.');
  await lockNomenclatures(db,[part]);
  const {rows:[item]}=await db.query(`select p.* from line l cross join lateral (${receiptReturnSql}) p
    where l.id=$1 and p.id=l.id`,[id]);
  if(!item)throw new Problem(409,'no_receipt','Не найдена проведённая приёмка по этой закупке.');
  return item;
}

export async function requestFromReceipt(c:Context,db:PoolClient,id:string,receipt:string,purchase:string,qty:string,version:number){
  const x=await lockedStock(db,id);
  if(x.request || x.version!==version || x.receipt_id!==receipt || x.purchase!==purchase || Number(x.available)<Number(qty))
    throw new Problem(409,'receipt_changed','Проверьте приёмку, отгрузку и свободный остаток. Обновите карточку.');
  const number=await nextReturn(db);
  const {rows:[doc]}=await db.query(`insert into return_order(number,kind,status,operation,counterparty_id,warehouse_id,author_id,organization_id,contract_id)
    select $1,'supplier','accepted','purchase',$2,$3,$4,organization_id,contract_id from receipt
    where id=$5 and posted and deleted_at is null and counterparty_id=$2 returning id,number`,
    [number,x.supplier,x.warehouse_id,userIdOf(c),receipt]);
  if(!doc)throw new Problem(409,'receipt_changed','Приёмка изменилась. Обновите карточку.');
  await db.query(`insert into return_item(return_id,line_id,quantity,prior_status,supplier_id,supplier_order_id)
    values($1,$2,$3,$4,$5,$6)`,[doc.id,id,qty,x.status,x.supplier,purchase]);
  await db.query('update line set version=version+1,updated_at=now() where id=$1',[id]);
  await record(c,{entity:'return_order',entityId:doc.id,action:'create',newValue:number,
    details:{receipt,purchase,lineId:id,quantity:qty}},db,{strict:true});
  return {...doc,lines:1};
}

export async function advanceReceiptReturn(c:Context,db:PoolClient,id:string,close:boolean){
  const {rows}=await db.query('select * from return_item where return_id=$1 for update',[id]);
  const item=rows[0];
  if(rows.length!==1 || Boolean(item.issued_at)!==close)
    throw new Problem(409,'issue_required','Проверьте передачу товара поставщику.');
  if(!close){
    const x=await lockedStock(db,item.line_id);
    if(x.supplier!==item.supplier_id || x.purchase!==item.supplier_order_id || x.request!==id ||
       Number(x.available)<Number(item.quantity))throw new Problem(409,'shortage','Проверьте поставщика, отгрузку и свободный остаток партии.');
    await addMove(db,{kind:'write_off',nomenclatureId:x.nomenclature_id,warehouseId:x.warehouse_id,cellId:x.cell_id,
      batchId:x.batch_id,lineId:x.id,quantity:item.quantity,authorId:userIdOf(c),comment:'Возврат поставщику '+id});
    await db.query('update return_item set issued_at=now(),issued_by=$2 where return_id=$1',[id,userIdOf(c)]);
  }
  await db.query('update line set version=version+1,updated_at=now() where id=$1',[item.line_id]);
  await record(c,{entity:'return_order',entityId:id,action:'update',field:'status',
    oldValue:close?'to_supplier':'accepted',newValue:close?'closed':'to_supplier',
    details:{lineId:item.line_id,quantity:item.quantity}},db,{strict:true});
}
