import {pool} from './db.ts';

export const purchaseCount = '(select count(distinct f.receipt_id) from purchase_fact f where f.supplier_id=cp.id)::text';

export async function purchaseFacts(id:string,limit:number) {
  const {rows}=await pool.query<{
    supplierId:string; supplier:string|null; price:string|null; quantity:string;
    date:string; orderNumber:string|null; receiptNumber:string|null; receiptId:string;
  }>(`select f.supplier_id as "supplierId", cp.name supplier, f.cost_price::text price,
       f.quantity::text, to_char(f.date,'DD.MM.YYYY') as date, f.order_number as "orderNumber",
       f.number as "receiptNumber",f.receipt_id as "receiptId"
     from purchase_fact f left join counterparty cp on cp.id=f.supplier_id
     where f.nomenclature_id=$1 and f.supplier_id is not null
     order by f.date desc,f.line_id desc limit $2`,[id,limit]);
  return rows;
}

export async function availableAnalogs(id:string,limit:number) {
  const {rows}=await pool.query<{
    id:string; name:string; article:string|null; extCode:string|null; price:string|null;
    onHand:string; available:string;
  }>(`select n.id,n.name,n.article,n.ext_code as "extCode",n.price::text,
       coalesce(sum(sb.on_hand),0)::text as "onHand",
       coalesce(sum(sb.on_hand-sb.reserved),0)::text as available
     from nomenclature n left join stock_balance sb on sb.nomenclature_id=n.id
     where n.deleted_at is null and not n.inactive and n.id<>$1
       and (n.analog_id=$1 or n.id=(select analog_id from nomenclature where id=$1))
     group by n.id order by n.name,n.id limit $2`,[id,limit]);
  return rows;
}
