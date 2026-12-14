import type {Context} from 'hono';
import {z} from 'zod';
import {roleOf,userIdOf} from './auth.ts';
import {record} from './audit.ts';
import {pool} from './db.ts';
import {uuid} from './domain/uuid.ts';
import {stepAt} from './domain/step-move.ts';
import {Problem,problemResponse} from './problem.ts';

const request=z.object({version:z.number().int().positive(),serviceIds:z.array(uuid).transform(ids=>ids.map(id=>id.toLowerCase()))
  .refine(ids=>new Set(ids).size===ids.length)});
function early(process:string,step:number) {
  return !!process && !!step && stepAt(process,step)?.nodes.some(n=>['N1','M1','M2'].includes(n));
}

export async function serviceChoices(id:string,role:string) {
  if (!['manager','admin','mechanic'].includes(role)) return null;
  const {rows:[l]}=await pool.query(`select l.process_id,l.process_step,l.status,l.service_type_id,l.norm_hours,n.kind
    from line l left join nomenclature n on n.id=l.nomenclature_id where l.id=$1 and not l.deleted and l.operation='sale'`,[id]);
  if (!l || l.service_type_id || l.norm_hours!=null || l.kind==='service') return null;
  const editable=role!=='mechanic' && l.status==='new' && !!early(l.process_id,l.process_step);
  const {rows}=await pool.query(`select s.id,coalesce(p.service_name,s.name) as name,s.active,
    coalesce(p.norm_hours,s.norm_hours) as hours,(a.line_id is not null or p.id is not null) as selected,
    to_char(p.planned_date,'DD.MM.YYYY') as day,t.line_id is not null as pending
    ${role==='admin'?`,coalesce(p.customer_price,s.customer_price) as price,
      round(coalesce(p.norm_hours,s.norm_hours)*coalesce(p.hourly_rate,s.hourly_rate),2) as cost`:''}
    from service_kind s left join line_service a on a.service_id=s.id and a.line_id=$1
    left join mechanic_plan p on p.service_id=s.id and p.line_id=$1 and p.cancelled_at is null
    left join mechanic_task t on t.service_id=s.id and t.line_id=$1
    where s.kind='repair-labor' and (a.line_id is not null or p.id is not null or
      ($2 and s.deleted_at is null and s.active)) order by s.name,s.id`,[id,editable]);
  return {editable,items:rows};
}

export async function setLineServices(c:Context) {
  if (!userIdOf(c) || !['admin','manager'].includes(roleOf(c)))
    return problemResponse(c,new Problem(403,'forbidden','Услуги назначает менеджер или администратор.'));
  const id=uuid.safeParse(c.req.param('id'));
  const parsed=request.safeParse(await c.req.json().catch(()=>null));
  if (!id.success || !parsed.success) return problemResponse(c,new Problem(400,'invalid','Проверьте выбранные услуги.'));
  const {version,serviceIds}=parsed.data;
  const db=await pool.connect();
  try {
    await db.query('begin');
    const {rows:[l]}=await db.query(`select l.* from line l left join nomenclature n on n.id=l.nomenclature_id
      where l.id=$1 and not l.deleted and l.operation='sale' and l.service_type_id is null and l.norm_hours is null
        and n.kind is distinct from 'service' and l.status='new' and l.version=$2 for update of l`,[id.data,version]);
    if (!l || !early(l.process_id,l.process_step)) throw new Problem(409,'changed','Обновите карточку. Услуги выбирают на N1, M1 или M2.');
    const prev=await db.query('select service_id from line_service where line_id=$1',[l.id]);
    const valid=await db.query(`select id from service_kind where id=any($1::uuid[]) and kind='repair-labor'
      and active and deleted_at is null order by id for share`,[serviceIds]);
    if (valid.rowCount!==serviceIds.length) throw new Problem(409,'inactive','Услуга отключена. Обновите список.');
    await db.query('delete from line_service where line_id=$1',[l.id]);
    await db.query('insert into line_service(line_id,service_id) select $1,unnest($2::uuid[])',[l.id,serviceIds]);
    await db.query('update line set version=version+1,updated_at=now() where id=$1',[l.id]);
    await record(c,{entity:'line',entityId:l.id,action:'update',field:'line_service',
      oldValue:prev.rows.map(r=>r.service_id),newValue:serviceIds},db,{strict:true});
    await db.query('commit');
    return c.json({ok:true});
  } catch(e) {
    await db.query('rollback');
    if(e instanceof Problem) return problemResponse(c,e);
    throw e;
  } finally {db.release();}
}
