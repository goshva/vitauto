import { lockOrder } from './order-scope.ts';
import type { Context } from 'hono';
import { z } from 'zod';
import { pool } from './db.ts';
import { record } from './audit.ts';
import { roleOf, userIdOf } from './auth.ts';
import { processById } from './domain/process-map.ts';
import { stepAt } from './domain/step-move.ts';
import { Problem } from './problem.ts';
import { assertNoTransfer } from './zone-tasks.ts';

const request = z.object({
  process:z.string(), step:z.coerce.number().int().min(2),
  ids:z.string().transform(s=>s.split(',')).pipe(z.array(z.string().uuid()).min(1)),
  versions:z.string().transform(s=>s.split(',')).pipe(z.array(z.coerce.number<string>().int().positive())),
  reason:z.string().trim().min(1).max(500), instructions:z.string().trim().min(1).max(1000),
  confirmed:z.literal('true'), orderScope:z.string().optional(),
});

export async function cloneSelection(c:Context, form:unknown, operation:string) {
  const actor = userIdOf(c), role = roleOf(c);
  const input = request.safeParse(form);
  if (!input.success) throw new Problem(400,'clone_input','Укажите причину, новые данные и подтвердите завершение исходных строк.');
  const {process,step,ids,versions,reason,instructions} = input.data;
  const target = stepAt(process,step-1);
  const current = processById(process)?.steps.find(s=>s.n===step);
  if (!target || !current) throw new Problem(409,'clone_step','У этого шага нет предыдущего узла.');
  if (!actor || (role!=='admin' && !current.roles.includes(role==='mechanic'?'chief_mechanic':role)))
    throw new Problem(403,'clone_role','Завершить процесс может ответственный за текущий шаг или администратор.');
  const expected = new Map(ids.map((id,i)=>[id,versions[i]]));
  const db = await pool.connect();
  try {
    await db.query('begin');
    const {rows} = await db.query(`select l.id,l.operation,l.version,l.status,l.process_id,l.process_step
      from line l join line_selection s on s.line_id=l.id and s.actor_id=$1
      where not l.deleted order by l.order_date,l.id for update of l,s`,[actor]);
    if (expected.size!==ids.length || versions.length!==ids.length || rows.length!==ids.length ||
        rows.some(l=>l.operation!==(operation==='all'?rows[0].operation:operation) || expected.get(l.id)!==l.version ||
          l.process_id!==process || l.process_step!==step || ['closed','cancelled','refused'].includes(l.status)))
      throw new Problem(409,'selection_changed','Состав выбора, данные или шаг изменились. Обновите список.');
    await assertNoTransfer(db,ids);
    if ((await db.query("select 1 from audit_log where entity='line' and field='process_clone' and entity_id=any($1::uuid[]) limit 1",[ids])).rowCount)
      throw new Problem(409,'already_cloned','Один из процессов уже завершён. Откройте новую строку из карточки исходной.');
    const orderKey = await lockOrder(db,ids,input.data.orderScope);
    for (const l of rows) {
      // Только исходная заявка. Документы, суммы, размещение и подтверждения остаются у оригинала.
      const {rows:[clone]} = await db.query(`insert into line
        (operation, customer_order_id, customer_id, contract_id, quantity, nomenclature_id,
         urgency, territory, order_date, author_id, process_id, process_step, status, comment)
        select operation,customer_order_id,customer_id,contract_id,quantity,
          case when $7 then null else nomenclature_id end,urgency,territory,current_date,$2,process_id,$3,$4,$5
        from line where id=$1 and version=$6 returning id`,
        [l.id,actor,target.n,target.status,instructions,l.version,target.nodes.includes('M2')]);
      await db.query(`insert into line_fact(id,client_order_number,fact_name,fact_qty,vehicle_plate,fact_article,fact_unit)
        select $1,client_order_number,fact_name,fact_qty,vehicle_plate,fact_article,fact_unit from line_fact where id=$2`,[clone.id,l.id]);
      await db.query('insert into line_mark(id,marked) values ($1,false)',[clone.id]);
      await db.query("update line set status='closed',version=version+1,updated_at=now() where id=$1",[l.id]);
      await db.query('update line_selection set line_id=$1 where actor_id=$2 and line_id=$3',[clone.id,actor,l.id]);
      await db.query('insert into line_order_part(line_id,part_no,inherited_key) values($1,0,$2)',[clone.id,orderKey]);
      const details = {process,orderKey,source:l.id,clone:clone.id,fromStep:step,toStep:target.n,
        fromStatus:l.status,cloneStatus:target.status,instructions};
      await record(c,{entity:'line',entityId:l.id,action:'transition',field:'process_clone',
        oldValue:l.status,newValue:'closed',comment:reason,details},db,{strict:true});
      await record(c,{entity:'line',entityId:clone.id,action:'create',field:'process_source',
        newValue:l.id,comment:reason,details},db,{strict:true});
    }
    await db.query('commit');
    return {count:rows.length,step:target.n,orderKey};
  } catch (e) {
    await db.query('rollback');
    throw e;
  } finally { db.release(); }
}
