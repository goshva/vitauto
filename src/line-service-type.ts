import type {Context} from 'hono';
import {z} from 'zod';
import {pool} from './db.ts';
import {roleOf,userIdOf} from './auth.ts';
import {record} from './audit.ts';
import {Problem} from './problem.ts';
import {uuid} from './domain/uuid.ts';
import {finalLine} from './domain/final-line.ts';

export interface LineType {id:string; name:string; code:string|null}

export async function lineTypes() {
  const {rows}=await pool.query<LineType>(`select id,name,code from service_kind
    where kind='line-type' and active and deleted_at is null
    order by case when code ~ '^[0-9]+$' then code::numeric end,code,name,id`);
  return rows;
}

export function canEditLineType(role:string,actor:string|null|undefined,row:Record<string,unknown>) {
  if (!actor || finalLine(String(row.status),row.processId as string,row.processStep as number)) return false;
  return role==='admin' || (role==='manager' && row.operation==='sale' && row.authorId===actor
    && !['shipped','return'].includes(String(row.status)));
}

const input=z.object({version:z.number().int().positive(),categoryId:uuid.nullable()});
export async function setLineType(c:Context) {
  const id=uuid.safeParse(c.req.param('id'));
  const parsed=input.safeParse(await c.req.json().catch(()=>null));
  if (!id.success || !parsed.success) throw new Problem(400,'invalid','Проверьте вид услуги.');
  const {categoryId,version}=parsed.data;
  const db=await pool.connect();
  try {
    await db.query('begin');
    const {rows:[line]}=await db.query(`select l.status,l.operation,l.version,l.service_category_id,
      l.process_id as "processId",l.process_step as "processStep",o.author_id as "authorId"
      from line l left join customer_order o on o.id=l.customer_order_id and o.deleted_at is null
      where l.id=$1 and not l.deleted for update of l`,[id.data]);
    if (!line || line.version!==version) throw new Problem(409,'changed','Строка изменена. Обновите её.');
    if (!canEditLineType(roleOf(c),userIdOf(c),line)) throw new Problem(403,'forbidden','Нельзя изменить вид услуги этой строки.');
    if (categoryId && !(await db.query(`select 1 from service_kind where id=$1 and kind='line-type'
      and active and deleted_at is null for share`,[categoryId])).rowCount)
      throw new Problem(409,'inactive','Вид услуги недоступен. Обновите список.');
    await db.query('update line set service_category_id=$2,version=version+1,updated_at=now() where id=$1',[id.data,categoryId]);
    await record(c,{entity:'line',entityId:id.data,action:'update',field:'service_category_id',
      oldValue:line.service_category_id,newValue:categoryId},db,{strict:true});
    await db.query('commit');
    return c.json({ok:true});
  } catch(e) {
    await db.query('rollback');
    throw e;
  } finally { db.release(); }
}
