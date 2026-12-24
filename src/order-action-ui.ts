import {receiptReturnSql} from './receipt-return.ts';
import {readHolds} from './reservation-ledger.ts';
import {confirmedReturnStock,returnSources} from './return-items.ts';
import {Hono} from 'hono';
import {guard,userIdOf,roleOf} from './auth.ts';
import {pool} from './db.ts';
import {esc,layout} from './views/html.ts';
import {uuid} from './domain/uuid.ts';
import {problemResponse} from './problem.ts';

export const orderActionUi=new Hono();
const query=async(sql:string,args:unknown[]=[]) => (await pool.query(sql,args)).rows;
const form=(endpoint:string,label:string,fields='',data:object={})=>
  `<form data-post="${esc(endpoint)}" data-body="${esc(JSON.stringify(data))}">${fields}
     <button type="submit">${esc(label)}</button><output role="alert"></output></form>`;
const link=(id:string,label:string)=>`<a href="/order-actions?order=${id}">${esc(label)}</a>`;

orderActionUi.get('/order-actions/due',async c=>{
  const denial=guard(c,'return.create');
  if(denial)return problemResponse(c,denial);
  c.header('Cache-Control','private, no-store');
  const [r]=await query(`select count(*) n from order_reminder t join customer_order o on o.id=t.order_id
    where t.assignee_id=$1 and t.done_at is null and t.cancelled_at is null and t.due_at<=now() and o.deleted_at is null`,[userIdOf(c)]);
  return c.text(Number(r.n)?' · '+r.n:'');
});

orderActionUi.get('/order-actions',async c=>{
  const denial=guard(c,'return.create');
  if(denial)return problemResponse(c,denial);
  const user=userIdOf(c),role=roleOf(c),commercial=!guard(c,'invoice.manage');
  const {order,line,key,search}=c.req.query();
  if(!user)return c.text('Войдите под своей учётной записью.',403);
  if((order&&!uuid.safeParse(order).success)||(line&&!uuid.safeParse(line).success)||(key&&!/^[a-f0-9]{32}$/.test(key)))
    return c.text('Неверный идентификатор',400);
  c.header('Cache-Control','private, no-store');
  const [selected]=order||key||line ? await query(`select o.id,o.number,o.author_id,cp.name
    from customer_order o left join counterparty cp on cp.id=o.counterparty_id
    where o.deleted_at is null and (o.id=$1 or exists(select 1 from line l join line_order_scope g on g.id=l.id
      where l.customer_order_id=o.id and not l.deleted and (l.id=$2 or g.order_key=$3))) limit 1`,[order||null,line||null,key||null]) : [];
  if((order||key||line)&&!selected)return c.text('Заказ не найден',404);
  const tasks=await query(`select t.*,o.number,u.full_name,t.due_at<=now() overdue,
      to_char(t.due_at at time zone 'Europe/Moscow','DD.MM.YYYY HH24:MI') due
    from order_reminder t join customer_order o on o.id=t.order_id and o.deleted_at is null
    join app_user u on u.id=t.assignee_id where t.done_at is null and t.cancelled_at is null
    and (t.assignee_id=$1 or t.author_id=$1 or $3) and ($2::uuid is null or t.order_id=$2)
    order by t.due_at`,[user,selected?.id??null,role==='admin']);
  let html=selected ? `<header><div><h2>Заказ ${esc(selected.number)}</h2><span>${esc(selected.name)}</span></div>
    <a href="/order-actions">← Все заказы</a></header>` : '';
  html+=`<section class="oa-reminders"><h3>Напоминания <span class="oa-count">${tasks.length}</span></h3>
    ${!tasks.length && !selected?'<p>Нет открытых напоминаний</p>':''}
    ${tasks.map(t=>`<div class="oa-row">${link(t.order_id,t.number)} <strong>${esc(t.title)}</strong>
      <span class="${t.overdue?'oa-due':''}">${t.overdue?'Срок наступил · ':''}${t.due} МСК · ${esc(t.full_name)}</span>
      ${t.assignee_id===user||role==='admin'?form('/order-actions/done','Выполнено','',{id:t.id}):''}
      ${t.author_id===user||role==='admin'?form('/order-actions/cancel','Отменить напоминание','',{id:t.id}):''}</div>`).join('')}`;
  if(!selected){
    const orders=await query(`select o.id,o.number,c.name from customer_order o left join counterparty c on c.id=o.counterparty_id
      where o.deleted_at is null and ($1='' or o.number ilike '%'||$1||'%' or c.name ilike '%'||$1||'%')
      order by o.date desc,o.id desc limit 60`,[(search||'').trim().slice(0,100)]);
    html+=`</section><section class="oa-orders"><form><input type="search" aria-label="Номер заказа или клиент" name="search" placeholder="Номер заказа или клиент" value="${esc(search||'')}"><button>Найти</button></form>
      <div class="oa-pair oa-head"><span>Номер заказа</span><span>Заказчик</span></div>
      ${orders.map(o=>`<div class="oa-pair">${link(o.id,o.number||o.id)}<span>${esc(o.name)}</span></div>`).join('')||'<p>Заказы не найдены</p>'}</section>`;
  }else{
    const canEdit=role==='admin'||selected.author_id===user;
    if(canEdit||role==='storekeeper'){
      const users=await query("select id,full_name from app_user where active and deleted_at is null and role in ('manager','storekeeper','admin') and ($1::uuid is null or id=$1) order by full_name",[role==='storekeeper'?user:null]);
      html+=form('/order-actions/reminders','Добавить напоминание',`
        <label>Действие<input name="title" maxlength="240" required></label>
        <label>Исполнитель<select name="assigneeId">${users.map(u=>`<option value="${u.id}" ${u.id===user?'selected':''}>${esc(u.full_name)}</option>`).join('')}</select></label>
        <label>Срок, МСК<input name="due" type="datetime-local" required></label>`,{orderId:selected.id});
    }
    html+='</section>'+await positions(selected.id,commercial,canEdit,role,user);
  }
  return c.html(layout({title:'Операции по заказам',testId:'order-actions',body:
    `<link rel="stylesheet" href="/static/order-actions.css?v=2"><div class="oa ${selected?'oa-detail':'oa-index'}">${html}</div><script src="/static/order-actions.js?v=compact-5" defer></script>`}));
});

async function positionRows(id:string,byLine=false){
  return query(`select l.id,l.status,l.version,l.nomenclature_id,v."reserveQty" held,v."receivedQty" received,
    wz.name zone,sc.code cell,ri2.quantity sent,so.number purchase_number,l.quantity,l.supplier_order_id,l.operation,l.shipment_doc_id,l.receipt_id,
    coalesce(n.name,f.fact_name,'Позиция') title,n.article,r.posted,s.status shipment_status,
    v."shippedQty" issued,v."returnedQty" returned,ro.id rid,ro.status rs,ro.number rn,
    case when v."receivedQty">0 and v."shippedQty"=0 then
      (select json_agg(p order by p.number,p.id) from (${receiptReturnSql}) p) end as direct,
    case when ro.status='accepted' then ${confirmedReturnStock('ro.id')} end as ready,
    case when ro.status='accepted' and child.id is null then (select json_agg(p) from (${returnSources}) p) end sources,
    ri.quantity rq,child.id sid,child.number sn,cp.name supplier,la."customerPaid",la."supplierPaid"
    from line l join line_view v on v.id=l.id left join line_fact f on f.id=l.id
    left join nomenclature n on n.id=l.nomenclature_id left join receipt r on r.id=l.receipt_id
    left join shipment s on s.id=l.shipment_doc_id left join return_order ro on ro.id=l.return_id and ro.deleted_at is null
    left join return_item ri on ri.return_id=ro.id and ri.line_id=l.id
    left join return_order child on child.source_return_id=ro.id and child.deleted_at is null
    left join warehouse_zone wz on wz.id=l.zone_id left join storage_cell sc on sc.id=l.cell_id
    left join supplier_order so on so.id=l.supplier_order_id and so.deleted_at is null
    left join return_item ri2 on ri2.return_id=child.id and ri2.line_id=l.id and ri2.issued_at is not null
    left join counterparty cp on cp.id=child.counterparty_id left join line_allocations la on la.line_id=l.id
    where ${byLine ? "l.id" : "l.customer_order_id"}=$1 and not l.deleted order by l.id`,[id]);
}

function returnForms(l:Awaited<ReturnType<typeof positionRows>>[number]){
  let actions="";
  for(const x of l.direct??[]){
    const label=`${esc(x.name)} · закупка ${esc(x.number)} · приёмка ${esc(x.receipt)}`;
    if(Number(x.sent)>0)actions+=`<p>Передано поставщику ${esc(x.sent)} · ${label}</p>`;
    if(x.request){
      actions+=`<p><a href="/documents/returns/${esc(x.request)}">Возврат поставщику ${esc(x.document)}</a> · количество ${esc(x.quantity)} · ${label}</p>`;
      if(x.state==='to_supplier')actions+=form('/returns/'+x.request+'/close','Закрыть возврат');
      else if(Number(x.available)>=Number(x.quantity))
        actions+=form('/returns/'+x.request+'/supplier','Подтвердить передачу поставщику');
      else actions+='<p>Передача недоступна. Проверьте остаток партии, резерв и перемещение.</p>';
    }else if(Number(x.available)>0){
      actions+=form('/returns','Оформить возврат поставщику',
        `<span>${label} · доступно ${esc(x.available)}</span>
        <label>Количество<input name="quantity" type="number" step="0.001" min="0.001" max="${esc(x.available)}" value="${esc(x.available)}" required></label>`,
        {kind:'supplier',lineIds:[x.id],receiptId:x.receipt_id,supplierOrderId:x.purchase,lineVersion:x.version});
    }else if(!Number(x.sent))actions+='<p>Возврат поставщику недоступен. Проверьте остаток партии, резерв и перемещение.</p>';
  }
  if(l.rid)actions+=`<p>Возврат ${esc(l.rn)} · ${esc(l.rq)} ${l.sid?' · '+esc(l.sn)+' · '+esc(l.supplier):''} · ${esc(({new:'Оформлен',accepted:'Принят',to_supplier:'Передан поставщику',closed:'Закрыт'} as Record<string,string>)[l.rs])}</p>`;
  if(l.rs==='new')actions+=form('/returns/'+l.rid+'/accept','Принять возврат');
  if(l.rs==='accepted'){
    if(!l.ready) actions+='<p>Возврат поставщику недоступен. Проверьте приёмку, свободный остаток партии и незавершённые перемещения.</p>';
    else if(!l.sid){
      const sources:{id:string,name:string,number:string}[]=l.sources??[];
      const select=sources.length>1?`<label>Закупка<select required name="supplierOrderId"><option value="">Выберите закупку</option>${sources.map(p=>`<option value="${p.id}">${esc(p.name)} · ${esc(p.number)}</option>`).join('')}</select></label>`:esc(sources[0]?.name??'');
      actions+=sources.length?form('/returns','Оформить возврат поставщику',select,{kind:'supplier',sourceReturnId:l.rid}):'<p>Проверьте связь с исходной закупкой.</p>';
    }
    else actions+=form('/returns/'+l.sid+'/supplier','Подтвердить передачу поставщику');
  }
  if(l.rs==='to_supplier')actions+=form('/returns/'+l.rid+'/close','Закрыть возврат');
  const left=Math.round((Number(l.issued)-Number(l.returned))*1000)/1000;
  if(l.operation==='sale'&&left>0&&(!l.rid||l.rs==='closed'))actions+=form('/returns','Возврат от клиента',
    `<label><input type="checkbox" required data-physical name="warehouseConfirmed" value="true"> Подтверждаю, что деталь поступила на склад</label>
    <label>Количество<input name="quantity" type="number" step="0.001" min="0.001" max="${left}" value="${left}" required></label>`,{kind:'client',lineIds:[l.id]});
  return actions;
}

export async function cardReturns(id:string){
  const [line]=await positionRows(id,true);
  if(!line)return '';
  const forms=returnForms(line);
  if(!forms)return '';
  const intake=line.rs==='new' || ((!line.rid || line.rs==='closed') && Number(line.issued)>Number(line.returned));
  if(intake && line.rs!=='new'){
    return `<button type="button" data-intake>Приёмка от клиента</button>
      <div hidden data-intake-fields>
      ${forms.replace('<button type="submit">','<button type="submit" disabled>')}</div>`;
  }
  return forms;
}

async function positions(order:string,commercial:boolean,canEdit:boolean,role:string,user:string){
  const lines=await positionRows(order);
  const zones=await query("select id,name from warehouse_zone where predefined and not inactive and deleted_at is null order by sort");
  const zone=`<label>Зона склада<select name="zoneId" required><option value="">Выберите зону</option>${zones.map(z=>`<option value="${z.id}">${esc(z.name)}</option>`).join('')}</select></label>`;
  const bills=commercial?await query(`select i.id,i.number,i.kind,i.supplier_order_id,i.amount-coalesce(sum(a.amount),0) free
    from invoice i left join invoice_allocation a on a.invoice_id=i.id and a.cancelled_at is null
    where i.status='paid' and i.deleted_at is null and i.paid_at is not null and
      ((i.kind='outgoing' and i.customer_order_id=$1) or (i.kind='incoming' and i.supplier_order_id in
      (select supplier_order_id from line where customer_order_id=$1 and not deleted))) group by i.id order by i.date`,[order]):[];
  const allocations=commercial?await query(`select a.id,a.line_id,a.amount,i.number from invoice_allocation a join invoice i on i.id=a.invoice_id
    join line l on l.id=a.line_id where l.customer_order_id=$1 and a.cancelled_at is null and i.deleted_at is null`,[order]):[];
  for(const l of lines){
    if(commercial && l.status==='reserve' && Number(l.held)>0 && !l.supplier_order_id && !l.receipt_id && !l.shipment_doc_id){
      const holds=await readHolds(pool,l.nomenclature_id,l.id);
      l.canRelease=holds.length>0&&holds.every(h=>h.owner===user);
    }
  }
  const columns = ['Кол-во','Резерв','Принято','Отгружено','Возвращено',...(commercial?['От клиента','Поставщику']:[])];
  const rows = lines.map(l=>{
    let actions=['cancelled','refused'].includes(l.status)?'<p>Отказ клиента · позиция отменена</p>':'';
    if(l.canRelease)actions+=form('/order-actions/release','Снять резерв','',{lineId:l.id,version:l.version});
    else if(commercial&&l.status==='reserve'&&Number(l.held)>0)actions+='<p>Снять резерв может только его владелец.</p>';
    if(canEdit && commercial && l.operation==='sale' && ['new','reserve'].includes(l.status)
      && !l.supplier_order_id && !l.receipt_id && !l.shipment_doc_id && !Number(l.customerPaid) && (!Number(l.held)||l.canRelease))
      actions+=form('/lines/transition','Отказ клиента','',{lineId:l.id,to:'cancelled'});
    if(l.receipt_id && l.posted===false) actions+=form('/receipts/'+l.receipt_id+'/post','Провести приёмку по всему документу',zone);
    if(l.shipment_status==='new' && role==='storekeeper') actions+=form('/shipments/'+l.shipment_doc_id+'/ship','Отгрузить всю ведомость',zone);
    actions+=returnForms(l);
    if(commercial){
      const choices=bills.filter(b=>Number(b.free)>0&&(b.kind==='incoming'?b.supplier_order_id===l.supplier_order_id:l.operation==='sale'));
      if(choices.length&&canEdit&&!['cancelled','refused'].includes(l.status))actions+=form('/order-actions/allocate','Распределить оплату',
        `<label>Оплаченный счёт<select name="invoiceId">${choices.map(b=>`<option value="${b.id}">${b.kind==='incoming'?'Поставщик':'Клиент'} · ${esc(b.number)} · остаток ${esc(b.free)} ₽</option>`).join('')}</select></label>
        <label>Сумма, ₽<input type="number" min="0.01" step="0.01" name="amount" required></label>`,{lineId:l.id,requestId:crypto.randomUUID()});
      for(const a of allocations.filter(a=>a.line_id===l.id))actions+=form('/order-actions/reverse','Отменить распределение',`Счёт ${esc(a.number)} · ${esc(a.amount)} ₽`,{id:a.id});
    }
    const values=[l.quantity,l.held,l.received,l.issued,l.returned,...(commercial?[l.customerPaid,l.supplierPaid]:[])];
    return `<section data-line="${l.id}"><div class="oa-grid"><div><h3>${esc(l.title)}</h3>
      <small>${esc([l.article,l.zone,l.cell].filter(Boolean).join(' · '))}</small></div>
      ${values.map((v,i)=>`<div class="oa-value"><span>${columns[i]}</span>${esc(String(v||0).replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'').replace('.',','))}${i>=5?' ₽':''}</div>`).join('')}</div>
      ${l.purchase_number?'<p>Закупка '+esc(l.purchase_number)+'</p>':''}
      ${l.sent?'<p>Передано поставщику '+esc(l.sent)+'</p>':''}
      ${actions?`<div class="oa-actions">${actions}</div>`:''}</section>`;
  }).join('');
  return `<div class="oa-items" style="--metrics:${columns.length}"><h3>Состав заказа <span class="oa-count">${lines.length}</span></h3>
    <div class="oa-grid oa-head"><span>Позиция и склад</span>${columns.map(c=>`<span>${c}</span>`).join('')}</div>${rows}</div>`;
}
