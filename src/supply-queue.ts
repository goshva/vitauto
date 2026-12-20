import { pool } from './db.ts';
import {noActiveMovements} from './line-reservation.ts';

export interface Delivery {
  id: string; number: string; supplier: string | null; due: string | null; days: number | null;
  remaining: number; transit: boolean; receipt: string | null;
}
export interface Demand {
  version?:number; mayReserve?:boolean; awaitingPurchase?:boolean;
  matchVersion?:number|null; original?:string; urgent?:boolean; mixedBranch?: boolean;
  id: string; number: string; customer: string; name: string; article: string; status: string;
  part: string | null; quantity: number; reserved: number; free: number; selected: boolean;
  supplier: string | null; deliveries: Delivery[]; missing: number; buy: number; uncertain: boolean;
}
export interface Bill { id: string; number: string; supplier: string; amount: number; order_id: string; status: string }

export async function supplyData(actor: string, lineId?: string) {
  const [lines, bills] = await Promise.all([
    pool.query<Demand>(`select l.id,case when l.operation='sale' and l.process_id='happy' and l.process_step=3
      and l.status='new' and l.supplier_order_id is null and l.supplier_offer_id is null
      and ${noActiveMovements('l')}
      and not exists(select 1 from line b where b.parent_line_id=l.id and not b.deleted)
      and (co.author_id=$1 or exists(select 1 from app_user u where u.id=$1 and u.role='admin')) then l.version end as "matchVersion",
      f.fact_article as original,coalesce(l.urgency,'')<>'' as urgent, coalesce(f.client_order_number,co.number,l.internal_order_number,'—') as number,
      cp.name as customer, coalesce(n.name,f.fact_name,'Без названия') as name, coalesce(n.article,f.fact_article) as article,
      l.status,l.version,l.nomenclature_id as part,l.quantity::float8 as quantity,l.supplier_id as supplier,
      (co.author_id=$1 or exists(select 1 from app_user u where u.id=$1 and u.role='admin')) is true as "mayReserve",
      (l.process_id='happy' and l.process_step=4 and l.supplier_order_id is null and l.status='ordered') as "awaitingPurchase",
      (l.process_id='mixed_order' and l.process_step in (3,4)) as "mixedBranch",
      exists(select 1 from line_selection where actor_id=$1 and line_id=l.id) as selected,
      (select coalesce(sum(case kind when 'reserve' then quantity when 'unreserve' then -quantity end),0)::float8
       from stock_move where line_id=l.id) as reserved,
      (select coalesce(sum(on_hand-reserved),0)::float8 from stock_balance where nomenclature_id=l.nomenclature_id) as free,
      coalesce((select json_agg(json_build_object('id',s.id,'number',s.number,'supplier',v.name,
        'due',to_char(s.receipt_date,'DD.MM.YYYY'),'days',(now() at time zone 'Europe/Moscow')::date-s.receipt_date::date,
        'transit',b.status='in_transit','remaining',case when s.status in ('received','cancelled') or r.posted then 0
          else greatest(0,b.quantity-coalesce((select sum(quantity) from stock_move where line_id=b.id and kind='receipt'),0)) end,
        'receipt',r.number) order by s.receipt_date nulls last,s.number)
        from line b join supplier_order s on s.id=b.supplier_order_id and s.deleted_at is null
        left join counterparty v on v.id=s.counterparty_id left join receipt r on r.id=b.receipt_id and r.deleted_at is null
        where not b.deleted and ((b.parent_line_id=l.id and b.operation='purchase' and b.nomenclature_id=l.nomenclature_id)
          or (b.id=l.id and not exists(select 1 from line p where p.parent_line_id=l.id and p.operation='purchase'
            and p.supplier_order_id=b.supplier_order_id and p.nomenclature_id=l.nomenclature_id and not p.deleted)))), '[]') as deliveries
      from line l left join customer_order co on co.id=l.customer_order_id left join counterparty cp on cp.id=coalesce(l.customer_id,co.counterparty_id)
      left join line_fact f on f.id=l.id left join nomenclature n on n.id=l.nomenclature_id
      where not l.deleted and l.operation='sale' and n.kind is distinct from 'service'
        and ($2::uuid is null or l.id=$2) and co.status is distinct from 'cancelled' and co.status is distinct from 'refused'
        and l.status in ('new','in_work','partially_ordered','ordered','reserve','paid','in_transit','acceptance','to_stock','assembly','ready_to_ship')
      order by co.number,l.id`, [actor,lineId ?? null]),
    pool.query<Bill>(`select i.id,i.number,c.name as supplier,i.amount::float8 as amount,i.supplier_order_id as order_id,i.status
      from invoice i left join counterparty c on c.id=i.counterparty_id
      where i.kind='incoming' and i.deleted_at is null order by i.date,i.number`),
  ]);
  for (const r of lines.rows) {
    const pending = r.deliveries.reduce((sum,d) => sum + d.remaining,0);
    r.uncertain = !r.part || r.quantity == null ||
      (!r.deliveries.length && ['partially_ordered','ordered','paid','in_transit'].includes(r.status)) ||
      (r.status === 'reserve' && !r.reserved);
    r.missing = Math.max(0, r.quantity - Math.max(0,r.reserved) - pending);
    r.buy = !r.uncertain && ['new','in_work','ordered'].includes(r.status) ?
      Math.max(0,r.missing-Math.max(0,r.free)) : 0;
  }
  return { rows: lines.rows, bills: bills.rows };
}
