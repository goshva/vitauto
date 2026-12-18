import { documentType } from './step-evidence.ts';
import { Hono, type Context } from 'hono';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool } from './db.ts';
import { roleOf, userIdOf } from './auth.ts';
import { record } from './audit.ts';
import { Problem } from './problem.ts';
import { uuid } from './domain/uuid.ts';
import { checkAccess } from './domain/access.ts';
import { MAX_FILE_BYTES, stepFacts, saveStepEvidence } from './step-evidence.ts';
import { reviewProcess } from './process-review.ts';
import { notifyStatus } from './notices.ts';
import { billingSnapshot,stageSql,billsSql } from './billing-preview.ts';

export const supplierBilling = new Hono();
const conflict = (message:string) => new Problem(409,'billing_conflict',message);
const bill = z.object({
  number:z.string().trim().min(1).max(100).regex(/^[^\x00-\x1f]+$/),
  date:z.iso.date(),due:z.iso.date(),
  amount:z.string().trim().regex(/^\d{1,13}([.,]\d{1,2})?$/).transform(v=>v.replace(',','.')).refine(v=>Number(v)>0),
}).refine(v=>v.due>=v.date);

const itemPrices=z.array(z.object({id:uuid,version:z.number().int(),
  price:z.string().regex(/^\d{1,13}(\.\d{1,2})?$/).refine(v=>Number(v)>0)})).min(1);

// Строки заказа уже заблокированы через stageSql. Проверяем состав и округление в БД.
async function fullInvoice(c:Context,db:PoolClient,id:string,amount:string,raw:unknown) {
  let input:unknown;
  try { input=JSON.parse(String(raw)); } catch { input=null; }
  const parsed=itemPrices.safeParse(input);
  if (!parsed.success || new Set(parsed.data.map(i=>i.id.toLowerCase())).size!==parsed.data.length)
    throw conflict('Проверьте позиции и цены счёта.');
  const {rows}=await db.query(`select l.id,l.quantity,p.price,l.cost_price,l.nomenclature_id,
      round(l.quantity*p.price,2) as amount,
      sum(round(l.quantity*p.price,2)) over()=$3::numeric as correct
    from line l left join jsonb_to_recordset($2::jsonb) as p(id uuid,version int,price numeric)
      on p.id=l.id and p.version=l.version
    where l.supplier_order_id=$1 and not l.deleted and not exists
      (select 1 from line child where child.parent_line_id=l.id and child.supplier_order_id=$1
        and child.operation='purchase' and not child.deleted)`,[id,JSON.stringify(parsed.data),amount]);
  if (rows.length!==parsed.data.length || rows.some(r=>!r.correct || !r.price || !(Number(r.quantity)>0) ||
      (r.cost_price!=null && Number(r.cost_price)!==Number(r.price))))
    throw conflict('Состав, цены или сумма изменились. Обновите заказ и сверьте счёт.');
  for (const row of rows) if (row.cost_price==null) {
    await db.query('update line set cost_price=$2,version=version+1,updated_at=now() where id=$1',[row.id,row.price]);
    await record(c,{entity:'line',entityId:row.id,action:'update',field:'cost_price',
      oldValue:null,newValue:row.price,details:{supplierOrderId:id,source:'incoming_invoice'}},db,{strict:true});
  }
  return rows.map(({id,nomenclature_id,quantity,price,amount})=>({id,nomenclature_id,quantity,price,amount}));
}

async function attachment(file:unknown) {
  if (!(file instanceof File) || (!file.name && !file.size)) return {};
  if (file.size>MAX_FILE_BYTES) throw new Problem(413,'too_large','Размер вложения превышает 5 МБ.');
  const bytes = Buffer.from(await file.arrayBuffer());
  const type = documentType(bytes);
  if (!type) throw new Problem(400,'bad_file','Выберите PDF, JPEG, PNG или WebP до 5 МБ.');
  return {bytes,type,name:file.name.replace(/[\x00-\x1f/\\]/g,'_').slice(0,200)};
}

function authorize(c:Context) {
  if (checkAccess(roleOf(c),'invoice.manage')) throw new Problem(403,'forbidden','Нет доступа к счетам.');
}

supplierBilling.get('/documents/supplier-orders/:id/invoices/:invoice/file',async c=>{
  authorize(c);
  const {id,invoice} = c.req.param();
  if (!uuid.safeParse(id).success || !uuid.safeParse(invoice).success) return c.notFound();
  const {rows:[file]} = await pool.query(`select file_name,file_type,file_data from invoice i
    join supplier_order s on s.id=i.supplier_order_id where s.id=$1 and i.id=$2 and i.kind='incoming'
    and i.deleted_at is null and s.deleted_at is null and file_data is not null`,[id,invoice]);
  if (!file) return c.notFound();
  return new Response(new Uint8Array(file.file_data),{headers:{
    'Content-Type':file.file_type,'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store',
    'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(file.file_name).replace(/'/g,'%27'),
  }});
});

type Line = {id:string;version:number;process_id:string;process_step:number;status:string;stage:string};
async function advance(c:Context,db:PoolClient,line:Line) {
  const {id,process_id:process,process_step:step,status} = line;
  const facts = await stepFacts(db,id);
  const r = reviewProcess(process,step,status,facts);
  if (!r.current || !r.next || r.blocks.length) throw conflict(r.blocks.join(' ') || 'Нет следующего шага.');
  const evidence = await saveStepEvidence(db,id,process,step,r.current.nodes,userIdOf(c)!,facts);
  await db.query('update line set process_step=$2,status=$3,version=version+1,updated_at=now() where id=$1',
    [id,r.next.n,r.result]);
  await record(c,{entity:'line',entityId:id,action:'step',field:'process_step',oldValue:step,newValue:r.next.n,
    details:{process,nodes:r.current.nodes,fromStatus:status,toStatus:r.result,evidence,confirmed:true}},db,{strict:true});
  if (status!==r.result) await notifyStatus(id,r.result,null,db,roleOf(c));
}

supplierBilling.post('/ui/supplier-orders/:id/billing',async c=>{
  authorize(c);
  const id = c.req.param('id');
  const form = await c.req.parseBody();
  const action = form.action;
  if (!uuid.safeParse(id).success || !userIdOf(c) || form.confirmed!=='true' ||
      !['add','send','pay','next'].includes(String(action))) throw new Problem(400,'invalid','Подтвердите действие.');
  const file = action==='add' ? await attachment(form.file) : {};
  const db = await pool.connect();
  try {
    await db.query('begin');
    const {rows:[order]} = await db.query(`select * from supplier_order where id=$1 and deleted_at is null for update`,[id]);
    if (!order || order.status!=='confirmed' || String(order.version)!==c.req.header('If-Match'))
      throw conflict('Проверьте подтверждение заказа и обновите карточку.');
    const {rows:lines} = await db.query<Line>(stageSql+' for update',[id]);
    const p1 = lines.filter(l=>l.stage==='P1'), m7 = lines.filter(l=>l.stage==='M7');
    if (!p1.length && !m7.length) throw conflict('В заказе нет строк на P1 или M7.');
    const {rows:bills} = await db.query(billsSql+' for update',[id]);
    if ((action==='send' || action==='next') && form.snapshot!==undefined && form.snapshot!==billingSnapshot(lines,bills))
      throw conflict('Строки или счета изменились. Откройте карточку заново и проверьте состав заказа.');
    if ([...p1,...m7].some(l=>!['ordered','paid'].includes(l.status) &&
        !(action==='next' && l.stage==='M7' && l.process_id==='delivery_split' && l.status==='shipped')))
      throw conflict('Проверьте статусы связанных строк заказа.');
    const drafts = bills.filter(b=>b.status==='draft');
    const unpaid = bills.filter(b=>b.status!=='paid');
    let event:string;
    let invoiceId = form.invoice;
    const transition = async (item:typeof bills[number],to:string)=>{
      await db.query(`update invoice set status=$2,paid_at=case when $2='paid' then now() else paid_at end,
        version=version+1,updated_at=now() where id=$1`,[item.id,to]);
      await record(c,{entity:'invoice',entityId:item.id,action:'transition',field:'status',oldValue:item.status,
        newValue:to,details:{supplierOrderId:id}},db,{strict:true});
    };
    if (action==='add') {
      if (!p1.length && bills.length) throw conflict('Счета уже переданы на оплату.');
      const parsed = bill.safeParse(form);
      if (!parsed.success) throw new Problem(400,'invalid_bill','Проверьте номер, положительную сумму и даты. Срок оплаты не может быть раньше даты счёта.');
      const {number,date,due,amount} = parsed.data;
      if (bills.some(b=>b.number?.trim().toLowerCase()===number.toLowerCase())) throw conflict('Этот счёт уже добавлен.');
      if (form.items!==undefined && bills.length) throw conflict('В заказе уже есть входящий счёт. Обновите карточку.');
      const items=form.items===undefined ? undefined : await fullInvoice(c,db,id,amount,form.items);
      const {rows:[created]} = await db.query(`insert into invoice(number,date,due_date,amount,kind,status,
        supplier_order_id,counterparty_id,organization_id,author_id,file_name,file_type,file_data)
        values ($1,$2,$3,$4,'incoming',$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
        [number,date,due,amount,p1.length?'draft':'sent',id,order.counterparty_id,order.organization_id,
          userIdOf(c),file.name,file.type,file.bytes]);
      invoiceId = created.id;
      await record(c,{entity:'invoice',entityId:created.id,action:'create',
        details:{supplierOrderId:id,number,date,due,amount,items,file:file.name}},db,{strict:true});
      event='Добавлен счёт № '+number;
    } else if (action==='send') {
      if (!bills.length || bills.some(b=>!(Number(b.amount)>0)) || (!p1.length && !drafts.length))
        throw conflict('Добавьте входящий счёт с положительной суммой.');
      for (const item of drafts) await transition(item,'sent');
      for (const line of p1) await advance(c,db,line);
      event='Счета переданы на оплату · M7';
    } else if (action==='pay') {
      const item = bills.find(b=>b.id===form.invoice);
      if (p1.length || !m7.length || drafts.length || item?.status!=='sent' || !(Number(item.amount)>0))
        throw conflict('Подтвердить оплату можно только по переданному счёту на M7.');
      await transition(item,'paid');
      if (unpaid.length===1) for (const line of m7) {
        if (line.status==='paid') continue;
        if (line.status!=='ordered') throw conflict('Сверьте статус строки на M7.');
        await db.query("update line set status='paid',version=version+1,updated_at=now() where id=$1",[line.id]);
        await record(c,{entity:'line',entityId:line.id,action:'transition',field:'status',oldValue:line.status,newValue:'paid',
          details:{invoice:item.id,supplierOrderId:id,node:'M7'}},db,{strict:true});
        await notifyStatus(line.id,'paid',null,db,roleOf(c));
      }
      event='Подтверждена оплата счёта № '+item.number;
    } else {
      if (p1.length || !bills.length || unpaid.length) throw conflict('Сначала подтвердите оплату всех счетов на M7.');
      for (const line of m7) await advance(c,db,line);
      event='Контроль оплаты завершён · M7';
    }
    await db.query('update supplier_order set version=version+1,updated_at=now() where id=$1',[id]);
    await record(c,{entity:'supplier_order',entityId:id,action:'update',field:'billing',newValue:event,
      details:{action,invoice:invoiceId,confirmed:true}},db,{strict:true});
    await db.query('commit');
    return c.json({message:event});
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally { db.release(); }
});
