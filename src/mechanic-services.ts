import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { uuid } from './domain/uuid.ts';
import { folded } from './sql-search.ts';
import { pool } from './db.ts';
import { roleOf, userIdOf } from './auth.ts';
import { record } from './audit.ts';
import { Problem, problemResponse } from './problem.ts';
import { servicePage } from './views/mechanic-services.ts';

export const services=new Hono();
const path='/mechanic-services';
const amount=z.string().regex(/^\d{1,10}(?:\.\d{1,2})?$/);
const edit=z.object({
  action:z.literal('save'),id:uuid.optional(),version:z.number().int().positive().optional(),
  name:z.string().trim().min(1).max(150).regex(/^[^\x00-\x1f]+$/),
  hours:z.string().regex(/^\d{1,5}(?:\.\d{1,2})?$/).refine(v=>Number(v)>0),
  price:amount,rate:amount,active:z.boolean(),
});
const action=z.discriminatedUnion('action',[edit,
  z.object({action:z.literal('plan'),line:uuid,service:uuid,version:z.number().int().positive(),date:z.iso.date()}),
  z.object({action:z.literal('cancel'),id:uuid}),
]);
const today="(now() at time zone 'Europe/Moscow')::date";
const eligible=`from line l join mechanic_part mp on mp.id=l.id join nomenclature n on n.id=l.nomenclature_id
  left join line_fact f on f.id=l.id where true`;
const part=`concat_ws(' · ',coalesce(l.internal_order_number,f.client_order_number,left(l.id::text,8)),
  f.vehicle_plate,n.name,n.article)`;
export async function planForLine(id:string,actor:string) {
  const {rows:[result]}=await pool.query(`select exists(select 1 ${eligible} and l.id=$1) as available,
    (select string_agg(service_name||' · '||norm_hours||' н·ч · '||to_char(planned_date,'DD.MM.YYYY'),', ' order by planned_date)
      from mechanic_plan where line_id=$1 and mechanic_id=$2 and cancelled_at is null) as tasks`,[id,actor]);
  return result;
}

const denied=(c:Context)=>problemResponse(c,new Problem(403,'forbidden','Действие недоступно для вашей роли.'));
const money=',customer_price,hourly_rate,round(norm_hours*hourly_rate,2) as cost';

services.get(path,showServices);
export async function showServices(c:Context) {
  const role=roleOf(c),actor=userIdOf(c),admin=role==='admin';
  if (!actor || (!admin && role!=='mechanic')) return denied(c);
  c.header('Cache-Control','private, no-store');
  const q=(c.req.query('q')??'').trim().slice(0,120);
  const line=uuid.safeParse(c.req.query('line')).data;
  const catalog=await pool.query(`select id,name,norm_hours,version${admin?',active'+money:''}
    from service_kind where kind='repair-labor' and deleted_at is null ${admin?'':'and active'} order by name,id`);
  const plans=await pool.query(`select p.id,p.service_name,p.norm_hours,to_char(p.planned_date,'DD.MM.YYYY') as day,
    u.full_name,${part} as part${admin?',p.customer_price,p.hourly_rate,round(p.norm_hours*p.hourly_rate,2) as cost':''}
    from mechanic_plan p join app_user u on u.id=p.mechanic_id join line l on l.id=p.line_id
    left join nomenclature n on n.id=l.nomenclature_id left join line_fact f on f.id=l.id
    where p.cancelled_at is null and ($1::boolean or p.mechanic_id=$2)
    order by p.planned_date,p.created_at`,[admin,actor]);
  const pending=await pool.query(`select t.line_id,t.service_id,s.name,s.version,s.norm_hours,${part} as part
    ${admin?',s.customer_price,round(s.hourly_rate*s.norm_hours,2) as cost':''}
    from mechanic_task t join line l on l.id=t.line_id join service_kind s on s.id=t.service_id
    join nomenclature n on n.id=l.nomenclature_id left join line_fact f on f.id=l.id
    where ($1::uuid is null or l.id=$1) and strpos(${folded(part)},$2)>0 order by l.order_date,l.id,s.name`,
    [line??null,q.toLowerCase()]);
  const parts=admin?[]:(await pool.query(`select l.id,${part} as label ${eligible}
    and ($1::uuid is null or l.id=$1) and strpos(${folded(part)},$2)>0
    order by l.updated_at desc,l.id limit 61`,[line??null,q.toLowerCase()])).rows;
  return c.html(servicePage({admin,parts,pending:pending.rows,q,line,catalog:catalog.rows,plans:plans.rows,
    today:new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date())}));
}

services.post(path,async c=>{
  const actor=userIdOf(c),role=roleOf(c);
  const input=action.safeParse(await c.req.json().catch(()=>null));
  if (!input.success) return problemResponse(c,new Problem(400,'invalid','Проверьте поля и точность чисел до двух знаков.'));
  const a=input.data;
  if (!actor || role!==(a.action==='save'?'admin':'mechanic')) return denied(c);
  const db=await pool.connect();
  try {
    await db.query('begin');
    if (a.action==='save') {
      const before=a.id?(await db.query(`select name,norm_hours,customer_price,hourly_rate,active from service_kind
        where id=$1 and kind='repair-labor' for update`,[a.id])).rows[0]:null;
      const args=[a.name,a.hours,a.price,a.rate,a.active];
      const result=a.id ? await db.query(`update service_kind set name=$1,norm_hours=$2,customer_price=$3,
        hourly_rate=$4,active=$5,version=version+1,updated_at=now()
        where id=$6 and version=$7 and kind='repair-labor' and deleted_at is null returning id`,[...args,a.id,a.version])
        : await db.query(`insert into service_kind(name,norm_hours,customer_price,hourly_rate,active,kind)
          values($1,$2,$3,$4,$5,'repair-labor') returning id`,args);
      if (!result.rowCount) throw new Problem(409,'changed','Услуга изменилась. Обновите список.');
      await record(c,{entity:'service_kind',entityId:result.rows[0].id,action:a.id?'update':'create',
        oldValue:before?.name,newValue:a.name,details:{directory:'mechanic-services',before,
          after:{name:a.name,norm_hours:a.hours,customer_price:a.price,hourly_rate:a.rate,active:a.active}}},db,{strict:true});
    } else if (a.action==='plan') {
      const found=await db.query('select l.id '+eligible+' and l.id=$1 for update of l',[a.line]);
      if (!found.rowCount) throw new Problem(409,'unavailable','Деталь ещё не поступила или уже выбыла.');
      const result=await db.query(`insert into mechanic_plan(line_id,service_id,mechanic_id,planned_date,
          service_name,norm_hours,customer_price,hourly_rate)
        select $1,id,$2,$3,name,norm_hours,customer_price,hourly_rate from service_kind
        where id=$4 and version=$5 and kind='repair-labor' and active and deleted_at is null
          and $3::date>=${today} for share returning id`,[a.line,actor,a.date,a.service,a.version]);
      if (!result.rowCount) throw new Problem(409,'changed','Проверьте дату и обновите список активных услуг.');
      await record(c,{entity:'line',entityId:a.line,action:'create',field:'mechanic_plan',
        newValue:result.rows[0].id,details:{date:a.date,service:a.service}},db,{strict:true});
    } else {
      const result=await db.query(`update mechanic_plan set cancelled_at=now() where id=$1 and mechanic_id=$2
        and cancelled_at is null returning line_id`,[a.id,actor]);
      if (!result.rowCount) throw new Problem(409,'changed','Работа недоступна для отмены.');
      await record(c,{entity:'line',entityId:result.rows[0].line_id,action:'delete',field:'mechanic_plan',
        oldValue:a.id},db,{strict:true});
    }
    await db.query('commit');
    return c.json({ok:true});
  } catch(e) {
    await db.query('rollback');
    if (e instanceof Problem) return problemResponse(c,e);
    if ((e as {code?:string}).code==='23505') return problemResponse(c,new Problem(409,'duplicate',
      a.action==='save'?'Услуга с таким названием уже есть.':'Эта работа уже запланирована для детали.'));
    throw e;
  } finally {db.release();}
});
