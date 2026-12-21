import { pool } from './db.ts';
import { paymentStage } from './payment-stage.ts';
import { processLoad,roleWork } from './process-load.ts';

export type Reminder = {
  id:string; number:string|null; supplier:string|null; amount:string|null; due:string|null;
  days:number|null; order_id:string|null; order_number:string|null; order_status:string|null;
  p1:string|null; m7:boolean; drafts:boolean;
};

export const taskRoles = ['manager','storekeeper','mechanic'] as const;
export type TaskRole = typeof taskRoles[number];

export async function taskDashboard(role:TaskRole) {
  const [work,bills]=await Promise.all([processLoad(),role==='manager'?paymentReminders():[]]);
  const active=work.filter(l=>l.kind!=='done');
  const counts=taskRoles.map(r=>({role:r,count:active.filter(l=>l.roles.includes(r)).length}));
  const rows=active.filter(l=>l.roles.includes(role)).map(l=>roleWork(l,role));
  const parts=new Map<string,string>();
  if (role!=='manager' && rows.length) {
    const items=await pool.query(`select id,concat_ws(' · ','№ '||"order",coalesce("nomenclatureArticle","factArticle"),
      coalesce(nomenclature,"factName")) as label from line_view where id=any($1::uuid[])`,[rows.map(l=>l.id)]);
    for (const item of items.rows) parts.set(item.id,item.label);
  }
  return {rows,bills,counts,parts};
}

async function paymentReminders() {
  // Одна запись на входящий счёт, даже если закупка и продажа относятся к одному заказу.
  const {rows}=await pool.query<Reminder>(`
    with stages as (
      select l.id,l.operation,l.supplier_order_id,${paymentStage} as stage
      from line l where not l.deleted and l.supplier_order_id is not null
        and l.status not in ('closed','cancelled','refused')
    ), orders as (
      select supplier_order_id,
        (array_agg(id order by operation='sale' desc,id) filter(where stage='P1'))[1] as p1,
        bool_or(stage='M7') as m7
      from stages group by supplier_order_id
    )
    select i.id,i.number,i.amount::text,cp.name as supplier,to_char(i.due_date,'DD.MM.YYYY') as due,
      i.due_date::date-(now() at time zone 'Europe/Moscow')::date as days,
      so.id as order_id,so.number as order_number,so.status as order_status,o.p1,o.m7,
      exists(select 1 from invoice d where d.supplier_order_id=so.id and d.kind='incoming'
        and d.deleted_at is null and d.status='draft') as drafts
    from invoice i left join supplier_order so on so.id=i.supplier_order_id
    left join orders o on o.supplier_order_id=so.id
    left join counterparty cp on cp.id=coalesce(i.counterparty_id,so.counterparty_id) and cp.deleted_at is null
    where i.deleted_at is null and i.kind='incoming' and i.status='sent' and i.paid_at is null
      and so.deleted_at is null and so.status is distinct from 'cancelled'
    order by i.due_date nulls last,i.date,i.number,i.id`);
  return rows;
}
