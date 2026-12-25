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
  id:string; version:number; price_source:string|null; estimated:boolean;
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
    pool.query<Item>(`select l.id,l.version,coalesce(n.name,f.fact_name) name,coalesce(n.article,f.fact_article) article,
        coalesce(u.name,f.fact_unit) unit,l.quantity,prices.price cost_price,round(l.quantity*prices.price,2) amount,
        l.cost_price is null estimated,
        case when l.cost_price is not null then null
          when offer.price>0 then 'Выбранное предложение'
          when candidate.price>0 then 'Предложение поставщика'
          when prior.price>0 then 'По заказу '||prior.number||' от '||prior.date end price_source,
        offer.delivery_days days,rc.number receipt,case when rc.posted then to_char(rc.date,'DD.MM.YYYY') end received
      from line l left join nomenclature n on n.id=l.nomenclature_id left join unit u on u.id=coalesce(n.package_unit_id,n.unit_id)
      join supplier_order so on so.id=l.supplier_order_id
      left join line_fact f on f.id=l.id left join supplier_offer offer on offer.id=l.supplier_offer_id
        and offer.supplier_id=so.counterparty_id and offer.nomenclature_id=l.nomenclature_id and offer.deleted_at is null
      left join lateral (
        select min(o.price) price from supplier_offer o
        where o.nomenclature_id=l.nomenclature_id and o.supplier_id=so.counterparty_id
          and o.deleted_at is null and o.price>0 having min(o.price)=max(o.price)
      ) candidate on l.cost_price is null
      left join lateral (
        select b.cost_price price,s.number,to_char(s.date,'DD.MM.YYYY') date
        from line b join supplier_order s on s.id=b.supplier_order_id
        where s.counterparty_id=so.counterparty_id and s.id<>so.id and s.date<=so.date
          and s.deleted_at is null and s.status in ('received','confirmed')
          and b.nomenclature_id=l.nomenclature_id and b.cost_price>0 and not b.deleted
          and (b.supplier_id is null or b.supplier_id=so.counterparty_id)
          and b.status not in ('cancelled','refused')
        order by s.date desc,s.created_at desc,s.number desc,b.operation='purchase' desc,b.id limit 1
      ) prior on l.cost_price is null and candidate.price is null
      cross join lateral (select coalesce(l.cost_price,case when offer.price>0 then offer.price end,
        candidate.price,prior.price) price) prices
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
  // Подсказки цен применимы только для первого входящего счёта.
  if (head.status!=='confirmed' || !(p1.length || m7.length) || bills.rows.some(b=>b.kind==='incoming')) {
    for (const item of items.rows) if (item.estimated) {
      item.cost_price=item.amount=item.price_source=null;
      item.estimated=false;
    }
  }
  return {head,p1:p1.length,m7:m7.length,destinations,items:items.rows,customers:customers.rows,bills:bills.rows,events:events.rows};
}

export type SupplierDetail = NonNullable<Awaited<ReturnType<typeof supplierDetail>>>;
