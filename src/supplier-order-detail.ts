import { paymentStage } from './payment-stage.ts';
import { stepAt } from './domain/step-move.ts';
import { pool } from './db.ts';
import type { SupplierOrderStatus } from './domain/supplier-order-state.ts';

type Head = {
  id:string; number:string; date:string; status:SupplierOrderStatus; version:number;
  supplier:string; full_name:string; inn:string; kpp:string; code:string; contract:string;
  organization:string; due:string; total:string|null; created:string;
};
type Item = {
  article:string; name:string; unit:string; quantity:string|null; cost_price:string|null;
  amount:string|null; days:number|null; receipt:string|null; received:string|null;
};
type Customer = {number:string; client_number:string; customer:string; internal:string};
type Bill = {due:string|null;filename:string|null;id:string; number:string; date:string; kind:string; status:string; amount:string|null; paid:string|null};
type Event = {at:string; login:string; action:string; field:string; old_value:string; new_value:string};

export async function supplierDetail(id:string) {
  const {rows:[head]} = await pool.query<Head>(`
    select s.id,s.number,s.version,s.status,s.total,to_char(s.date,'DD.MM.YYYY') date,
           to_char(s.created_at at time zone 'Europe/Moscow','DD.MM.YYYY HH24:MI') created,
           to_char(s.receipt_date,'DD.MM.YYYY') due,cp.name supplier,cp.full_name,cp.inn,cp.kpp,cp.code,
           coalesce(c.contract_no,c.name) contract,o.name organization
      from supplier_order s left join counterparty cp on cp.id=s.counterparty_id
      left join contract c on c.id=s.contract_id left join organization o on o.id=s.organization_id
     where s.id=$1 and s.deleted_at is null`,[id]);
  if (!head) return null;
  const [items,customers,bills,events,stages] = await Promise.all([
    // Если закупка выделена отдельной дочерней строкой, её родителя второй раз не считаем.
    pool.query<Item>(`select coalesce(n.name,f.fact_name) name,coalesce(n.article,f.fact_article) article,
        coalesce(u.name,f.fact_unit) unit,l.quantity,l.cost_price,round(l.quantity*l.cost_price,2) amount,
        offer.delivery_days days,rc.number receipt,case when rc.posted then to_char(rc.date,'DD.MM.YYYY') end received
      from line l left join nomenclature n on n.id=l.nomenclature_id left join unit u on u.id=n.unit_id
      left join line_fact f on f.id=l.id left join supplier_offer offer on offer.id=l.supplier_offer_id
        and offer.supplier_id=l.supplier_id and offer.deleted_at is null
      left join receipt rc on rc.id=l.receipt_id and rc.deleted_at is null
      where l.supplier_order_id=$1 and not l.deleted and not exists
        (select 1 from line child where child.parent_line_id=l.id and child.supplier_order_id=$1
          and child.operation='purchase' and not child.deleted)
      order by l.order_date,l.id`,[id]),
    pool.query<Customer>(`select co.number,co.client_order_number client_number,cp.name customer,
        min(l.internal_order_number) internal
      from customer_order co left join counterparty cp on cp.id=co.counterparty_id
      left join line l on l.customer_order_id=co.id and not l.deleted and l.operation='sale'
      where co.deleted_at is null and co.id in
        (select customer_order_id from supplier_order where id=$1 union
         select customer_order_id from line where supplier_order_id=$1 and not deleted)
      group by co.id,cp.name order by co.number`,[id]),
    pool.query<Bill>(`select id,number,to_char(date,'DD.MM.YYYY') date,kind,status,amount,file_name filename,to_char(due_date,'DD.MM.YYYY') due,
        to_char(paid_at at time zone 'Europe/Moscow','DD.MM.YYYY') paid
      from invoice where supplier_order_id=$1 and deleted_at is null order by invoice.date desc,number`,[id]),
    pool.query<Event>(`select to_char(at at time zone 'Europe/Moscow','DD.MM.YYYY HH24:MI') at,
        login,action,field,old_value,new_value from audit_log
      where entity='supplier_order' and entity_id=$1 order by audit_log.at desc,id desc`,[id]),
    pool.query<{stage:string;process_id:string;process_step:number}>(`select ${paymentStage} stage,l.process_id,l.process_step
      from line l where not l.deleted and l.supplier_order_id=$1`,[id]),
  ]);
  const p1 = stages.rows.filter(l=>l.stage==='P1');
  const m7 = stages.rows.filter(l=>l.stage==='M7');
  const destinations = [...new Set(m7.map(l=>stepAt(l.process_id,l.process_step+1)?.nodes.join(' + ')))];
  return {head,p1:p1.length,m7:m7.length,destinations,items:items.rows,customers:customers.rows,bills:bills.rows,events:events.rows};
}

export type SupplierDetail = NonNullable<Awaited<ReturnType<typeof supplierDetail>>>;
