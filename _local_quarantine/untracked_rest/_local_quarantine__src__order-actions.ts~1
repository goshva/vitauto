import {releaseLogged,noActiveMovements,resetReleasedLine} from './line-reservation.ts';
import {record} from './audit.ts';
import {Hono,type Context} from 'hono';
import {z} from 'zod';
import {actorOf,guard,roleOf,userIdOf} from './auth.ts';
import {checkOrderAuthor} from './domain/document-rights.ts';
import {pool} from './db.ts';
import {Problem} from './problem.ts';
import {uuid} from './domain/uuid.ts';

export const orderActions=new Hono();

function actor(c:Context,action:'invoice.manage'|'return.create'|'line.transition'){
  const denied=guard(c,action);
  if(denied) throw denied;
  const id=userIdOf(c);
  if(!id)throw new Problem(403,'login','Войдите под своей учётной записью.');
  return id;
}
async function body<T>(c:Context,schema:z.ZodType<T>){
  const parsed=schema.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success)throw new Problem(400,'bad_request','Проверьте заполнение полей.');
  return parsed.data;
}

// Распределение уже оплаченного счёта. Проводить оплату повторно не требуется.
orderActions.post('/order-actions/allocate',async c=>{
  const user=actor(c,'invoice.manage');
  const p=await body(c,z.object({invoiceId:uuid,lineId:uuid,requestId:uuid,
    amount:z.string().regex(/^\d{1,13}(?:\.\d{1,2})?$/).refine(v=>Number(v)>0)}));
  const db=await pool.connect();
  try{
    await db.query('begin');
    const {rows:[bill]}=await db.query(`select * from invoice where id=$1 and deleted_at is null
      and status='paid' and paid_at is not null and amount>0 for update`,[p.invoiceId]);
    if(!bill)throw new Problem(409,'not_paid','Нужен оплаченный счёт с положительной суммой.');
    const {rows:[line]}=await db.query(`select l.id,co.author_id from line l
      join customer_order co on co.id=l.customer_order_id and co.deleted_at is null
      where l.id=$1 and not l.deleted and l.status not in ('cancelled','refused')
      and (($2='outgoing' and l.operation='sale' and l.customer_order_id=$3)
        or ($2='incoming' and l.supplier_order_id=$4 and exists
          (select 1 from supplier_order so where so.id=$4 and so.deleted_at is null and so.status<>'cancelled')
          and not exists(select 1 from line b where b.parent_line_id=l.id and not b.deleted
            and b.operation='purchase' and b.supplier_order_id=$4)))
      for update of l,co`,[p.lineId,bill.kind,bill.customer_order_id,bill.supplier_order_id]);
    if(!line)throw new Problem(409,'wrong_line','Позиция не относится к этому счёту.');
    const deny=checkOrderAuthor(actorOf(c),line.author_id);
    if(deny)throw deny;
    const saved=await db.query(`insert into invoice_allocation(id,invoice_id,line_id,amount,author_id)
      select $1,$2,l.id,$4::numeric,$5 from line l join invoice i on i.id=$2
      where l.id=$3 and $4::numeric<=i.amount-coalesce((select sum(amount) from invoice_allocation
        where invoice_id=i.id and cancelled_at is null),0)
      and $4::numeric<=round(l.quantity*(case when i.kind='incoming' then l.cost_price else l.sale_price end),2)
        -coalesce((select sum(a.amount) from invoice_allocation a join invoice other on other.id=a.invoice_id
          where a.line_id=l.id and a.cancelled_at is null and other.deleted_at is null and other.kind=i.kind
            and other.status='paid' and other.paid_at is not null),0)
      on conflict(id) do nothing returning id`,[p.requestId,p.invoiceId,p.lineId,p.amount,user]);
    if(!saved.rowCount)throw new Problem(409,'allocation_limit','Повтор операции или превышена сумма строки либо счёта.');
    await db.query('commit');
    return c.json({id:p.requestId},201);
  }catch(e){await db.query('rollback');throw e;}finally{db.release();}
});

orderActions.post('/order-actions/reverse',async c=>{
  const user=actor(c,'invoice.manage');
  const {id}=await body(c,z.object({id:uuid}));
  const r=await pool.query(`update invoice_allocation set cancelled_at=now(),cancelled_by=$2
    where id=$1 and cancelled_at is null and (author_id=$2 or $3)`,[id,user,roleOf(c)==='admin']);
  if(!r.rowCount)throw new Problem(409,'allocation_locked','Распределение уже отменено или принадлежит другому сотруднику.');
  return c.json({id});
});

orderActions.post('/order-actions/reminders',async c=>{
  const user=actor(c,'return.create');
  const p=await body(c,z.object({orderId:uuid,assigneeId:uuid,title:z.string().trim().min(1).max(240),due:z.iso.datetime({offset:true})}));
  const {rows:[order]}=await pool.query('select author_id from customer_order where id=$1 and deleted_at is null',[p.orderId]);
  if(!order)throw new Problem(404,'missing','Заказ не найден.');
  if(roleOf(c)!=='storekeeper'){
    const denial=checkOrderAuthor(actorOf(c),order.author_id);
    if(denial)throw denial;
  }else if(p.assigneeId!==user)throw new Problem(403,'forbidden','Кладовщику доступны личные напоминания.');
  const {rows:[saved]}=await pool.query(`insert into order_reminder(order_id,author_id,assignee_id,title,due_at)
    select $1,$2,id,$4,$5 from app_user where id=$3 and active and deleted_at is null
      and role in ('admin','manager','storekeeper') returning id`,[p.orderId,user,p.assigneeId,p.title,p.due]);
  if(!saved)throw new Problem(409,'assignee','Исполнитель недоступен.');
  return c.json(saved,201);
});
orderActions.post('/order-actions/done',async c=>{
  const user=actor(c,'return.create');
  const {id}=await body(c,z.object({id:uuid}));
  const r=await pool.query(`update order_reminder set done_at=now(),done_by=$2
    where id=$1 and done_at is null and cancelled_at is null and (assignee_id=$2 or $3)`,[id,user,roleOf(c)==='admin']);
  if(!r.rowCount)throw new Problem(409,'task_locked','Напоминание уже выполнено или назначено другому сотруднику.');
  return c.json({id});
});

orderActions.post('/order-actions/cancel',async c=>{
  const user=actor(c,'return.create');
  const {id}=await body(c,z.object({id:uuid}));
  const r=await pool.query(`update order_reminder set cancelled_at=now(),cancelled_by=$2
    where id=$1 and done_at is null and cancelled_at is null and (author_id=$2 or $3)`,[id,user,roleOf(c)==='admin']);
  if(!r.rowCount)throw new Problem(409,'task_locked','Напоминание уже закрыто или создано другим сотрудником.');
  return c.json({id});
});

orderActions.post('/order-actions/reselect',async c=>{
  actor(c,'line.transition');
  const p=await body(c,z.object({lineId:uuid,version:z.number().int().positive()}));
  const db=await pool.connect();
  try{
    await db.query('begin');
    const {rows:[l]}=await db.query(`select o.author_id from line l join customer_order o on o.id=l.customer_order_id
      where l.id=$1 and l.version=$2 and not l.deleted and l.operation='sale' and l.status='ordered'
        and l.process_id='happy' and l.process_step=4 and o.deleted_at is null
        and o.status not in ('closed','cancelled','refused') and l.supplier_order_id is null
        and l.receipt_id is null and l.shipment_doc_id is null
        and ${noActiveMovements('l')}
        and not exists(select 1 from zone_task where line_id=l.id and done_at is null)
      for update of l,o`,[p.lineId,p.version]);
    if(!l)throw new Problem(409,'linked','Строка изменилась или уже есть связанные документы.');
    const denial=checkOrderAuthor(actorOf(c),l.author_id);
    if(denial)throw denial;
    await db.query("update line set status='new',process_step=3,version=version+1,updated_at=now() where id=$1",[p.lineId]);
    await record(c,{entity:'line',entityId:p.lineId,action:'step',field:'process_step',oldValue:'4',newValue:'3',
      comment:'Возврат с M4 на подбор M2 до закупки'},db,{strict:true});
    await db.query('commit');
    return c.json({id:p.lineId});
  }catch(e){await db.query('rollback');throw e;}finally{db.release();}
});

orderActions.post('/order-actions/release',async c=>{
  actor(c,'line.transition');
  const p=await body(c,z.object({lineId:uuid,version:z.number().int().positive()}));
  const db=await pool.connect();
  try{
    await db.query('begin');
    const {rows:[l]}=await db.query(`select l.nomenclature_id from line l
      join customer_order o on o.id=l.customer_order_id
      where l.id=$1 and l.version=$2 and not l.deleted and l.status='reserve' and l.operation='sale'
      and l.supplier_order_id is null and l.receipt_id is null and l.shipment_doc_id is null
      and o.deleted_at is null and o.status not in ('closed','cancelled','refused')
      and not exists(select 1 from zone_task t where t.line_id=l.id and t.done_at is null)
      for update of l,o`,[p.lineId,p.version]);
    if(!l?.nomenclature_id||!await releaseLogged(c,db,l.nomenclature_id,p.lineId,'Снят резерв владельцем'))
      throw new Problem(409,'reserve_changed','Обновите позицию и проверьте резерв.');
    await resetReleasedLine(db,p.lineId);
    await record(c,{entity:'line',entityId:p.lineId,action:'transition',field:'status',
      oldValue:'reserve',newValue:'new',comment:'Снят резерв владельцем'},db,{strict:true});
    await db.query('commit');
    return c.json({id:p.lineId});
  }catch(e){await db.query('rollback');throw e;}finally{db.release();}
});
