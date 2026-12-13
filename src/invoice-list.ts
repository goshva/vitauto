import { pool } from './db.ts';
import { invoiceSelect, toItem, type InvoiceRow } from './invoices-query.ts';
import { managedInvoice } from './payment-stage.ts';
import { folded } from './sql-search.ts';
import { sizes } from './views/list-pages.ts';

export const sortLabels = {
  date:'Дата',amount:'Сумма',number:'Номер',counterparty:'Контрагент',kind:'Вид',status:'Состояние',
};
const columns: Record<keyof typeof sortLabels,string> = {
  date:'m.date',amount:'m.amount::numeric',number:'m.number',counterparty:'m.counterparty',kind:'m.kind',
  status:"case m.status when 'draft' then 1 when 'sent' then 2 when 'paid' then 3 end",
};

function date(value='') {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return '';
  const d=new Date(value);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===value ? value : '';
}
function amount(value='') {
  const clean=value.trim().replace(',','.');
  return /^\d{1,13}(\.\d{1,2})?$/.test(clean) ? clean : '';
}

export function invoiceParams(input:Record<string,string>) {
  const page=Number(input.page);
  const key=input.sort?.replace(/-asc$/,'') ?? '';
  const sort=Object.hasOwn(columns,key) ? key as keyof typeof columns : 'date';
  return {
    number:input.number?.trim() ?? '',counterparty:input.counterparty?.trim() ?? '',comment:input.comment?.trim() ?? '',
    kind:input.kind==='incoming'||input.kind==='outgoing' ? input.kind : '',
    status:['draft','sent','paid'].includes(input.status ?? '') ? input.status! : '',
    from:date(input.from),to:date(input.to),min:amount(input.min),max:amount(input.max),
    sort,asc:input.sort===sort+'-asc',size:sizes.includes(Number(input.size))?Number(input.size):50,
    page:Number.isInteger(page) && page>0 && page<=2147483647?page:1,
  };
}
export type InvoiceParams=ReturnType<typeof invoiceParams>;

export async function loadInvoices(q:InvoiceParams) {
  const params:unknown[]=[q.size,q.page];
  const where=['i.deleted_at is null'];
  function add(value:string,expr:string) {
    if (value) where.push(expr.replace('?', '$'+params.push(value)));
  }
  for (const [value,column] of [[q.number,'i.number'],[q.counterparty,'c.name'],[q.comment,'i.comment']] as const)
    add(value.toLowerCase(),`strpos(${folded(column)},?)>0`);
  add(q.status,'i.status=?');
  add(q.kind,'i.kind=?');
  add(q.from,'i.date>=?::date');
  add(q.to,'i.date<(?::date+1)');
  add(q.min,'i.amount>=?::numeric');
  add(q.max,'i.amount<=?::numeric');
  const order=columns[q.sort]+(q.asc?' asc':' desc')+' nulls last, m.date desc,m.number desc,m.id';
  const {rows}=await pool.query<InvoiceRow & {order_id:string|null;total:number;unpaid:string}>(`
    with matched as (
      ${invoiceSelect('case when '+managedInvoice+' then i.supplier_order_id end order_id, ')}
      where ${where.join(' and ')}
    ), totals as (
      select count(*)::int total,coalesce(sum(amount::numeric) filter(where status<>'paid'),0)::text unpaid
      from matched
    ), page as (
      select m.* from matched m order by ${order}
      limit $1::int offset (select least($2::int-1,(total-1)/$1::int)*$1::int from totals)
    )
    select t.*,m.* from totals t left join page m on true order by ${order}`,params);
  const {total,unpaid}=rows[0]!;
  return {total,unpaid,rows:rows.filter(r=>r.id).map(r=>({...toItem(r),orderId:r.order_id}))};
}
