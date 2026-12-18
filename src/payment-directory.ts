import { pool } from './db.ts';
import { folded } from './sql-search.ts';
import { esc,layout } from './views/html.ts';
import { directoryLinks } from './views/directories.ts';
import { option,pagination } from './views/list-pages.ts';
import { invoiceStatusTitle } from './domain/invoice-state.ts';

const types={incoming:'Входящие',outgoing:'Исходящие',virtual:'Виртуальные закупки'};
const money=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'});
const url='/directories?kind=billing';

export async function paymentDirectory(input:Record<string,string>,admin:boolean) {
  const q=(input.q??'').trim().slice(0,120);
  const type=Object.hasOwn(types,input.type??'')?input.type!:'';
  const status=['draft','sent','paid'].includes(input.status??'')?input.status!:'';
  const page=Math.max(1,Math.min(100000,Math.trunc(Number(input.page))||1));
  const size=40;
  const params=new URLSearchParams({kind:'billing',type,status,q});
  const {rows}=await pool.query(`with records as (
    select i.id,i.kind::text as kind,i.number,i.date::date as issued,i.status::text as status,
      i.amount,i.due_date::date as due,i.paid_at as paid,c.name as party,so.id as supplier_order,so.number as reference
    from invoice i left join counterparty c on c.id=i.counterparty_id
    left join supplier_order so on so.id=i.supplier_order_id and so.deleted_at is null
    where i.deleted_at is null
    union all
    select l.id,'virtual',null,null,l.status::text,round(l.quantity*l.cost_price,2),null,
      (select max(a.at) from audit_log a where a.entity='line' and a.entity_id=l.id and a.field='process_step'
        and a.details->>'decision'='approve' and a.details->>'process'='virtual_buy'),
      cp.name,null,l.internal_order_number
    from line l left join counterparty cp on cp.id=l.supplier_id
    where not l.deleted and l.operation='sale' and l.process_id='virtual_buy' and l.process_step=5 and l.status='paid'
  ), matches as (
    select * from records where ($1='' or kind=$1) and ($2='' or status=$2)
      and strpos(${folded("concat_ws(' ',number,party,reference)")},$3)>0
  ), totals as (select count(*)::int as total from matches)
  select m.*,t.total,to_char(issued,'DD.MM.YYYY') as issue_date,to_char(due,'DD.MM.YYYY') as due_date,
      to_char(paid at time zone 'Europe/Moscow','DD.MM.YYYY') as paid_date
    from totals t left join (select * from matches order by coalesce(issued,paid::date) desc nulls last,id
      limit $4::int offset (select least($5::int-1,greatest(total-1,0)/$4::int)*$4::int from totals)) m on true
    order by coalesce(issued,paid::date) desc nulls last,id`,[type,status,q.toLowerCase(),size,page]);
  const total=rows[0].total;
  const body=rows.filter(r=>r.id).map(r=>{
    const virtual=r.kind==='virtual';
    const link=virtual?'/line?card='+r.id:'/invoices?number='+encodeURIComponent(r.number??'')+'#invoice-'+r.id;
    const reference=r.supplier_order?`<a href="/documents/supplier-orders/${r.supplier_order}#billing">${esc(r.reference)}</a>`:'';
    const state=r.status==='sent' && r.kind==='incoming'?'На оплате':invoiceStatusTitle(r.status);
    return `<tr data-testid="payment-${r.id}"><td>${types[r.kind as keyof typeof types]}</td>
      <td><a href="${link}">${esc(virtual?r.reference||'Открыть строку':r.number||'Без номера')}</a> ${reference}</td>
      <td>${esc(r.party||'—')}</td><td>${r.issue_date||'—'}</td><td>${r.due_date||'—'}</td>
      <td class="c-num">${r.amount==null?'—':money.format(Number(r.amount))}</td>
      <td>${esc(state)}</td><td>${r.paid_date||'—'}</td></tr>`;
  }).join('');
  return layout({active:'directories',title:'Справочники',testId:'page-payments',body:`
    <section class="dir">${directoryLinks(admin,'billing')}
    <div class="dir-tools"><h2>Счета и оплата · ${total}</h2>
      <form action="/directories" method="get">
        <input type="hidden" name="kind" value="billing">
        <input name="q" type="search" placeholder="Счёт, заказ, контрагент" aria-label="Поиск по счетам и оплате" value="${esc(q)}" maxlength="120">
        <select name="type" aria-label="Вид"><option value="">Все виды</option>${Object.entries(types).map(([key,name])=>option(key,name,type)).join('')}</select>
        <select name="status" aria-label="Статус"><option value="">Все статусы</option>${option('draft','Черновик',status)}${option('sent','На оплате / отправлен',status)}${option('paid','Оплачен',status)}</select>
        <button>Найти</button><a href="${url}">Сбросить</a>
      </form></div>
    <p class="hint">Для виртуальной закупки указан номер заказа. Прочерк означает, что данных нет.</p>
    ${total?`<div class="dir-scroll"><table><thead><tr><th>Вид</th><th>Счёт / заказ</th><th>Контрагент</th><th>Дата счёта</th><th>Оплатить до</th><th>Сумма</th><th>Статус</th><th>Дата оплаты</th></tr></thead><tbody>${body}</tbody></table></div>`:'<p>По этому отбору записей нет.</p>'}
    ${pagination('/directories','счетов и оплат',{page,size},total,params)}</section>`});
}
