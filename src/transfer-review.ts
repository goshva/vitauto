import type { Context } from 'hono';
import { z } from 'zod';
import { roleOf,userIdOf } from './auth.ts';
import { pool } from './db.ts';
import { uuid } from './domain/uuid.ts';
import { oneOrder } from './order-scope.ts';
import { Problem,problemResponse } from './problem.ts';
import { applyTransfer } from './zone-task-action.ts';
import { canonLoadRows } from './lines-query.ts';
import { filtersOfBody,linesPanel } from './lines-ui.ts';

const batch=z.array(z.object({id:uuid,taskId:uuid,version:z.number().int()})).min(1).max(500);

export async function reviewTransfers(c:Context) {
  const actor=userIdOf(c);
  if (!actor || roleOf(c)!=='storekeeper')
    return problemResponse(c,new Problem(403,'keeper_only','Просмотр подтверждает кладовщик.'));
  const form=await c.req.parseBody();
  let items:unknown;
  try { items=JSON.parse(String(form.transfers)); } catch { items=null; }
  const parsed=batch.safeParse(items);
  if (!parsed.success || form.confirmed!=='true')
    return problemResponse(c,new Problem(400,'bad_request','Подтвердите просмотр выбранных заданий.'));
  const op=form.view==='all'?'all':form.view==='purchases'?'purchase':'sale';
  const filters=filtersOfBody(form);
  const taskRole=filters.tasks==='all'?undefined:filters.tasks&&filters.tasks!=='mine'?filters.tasks:'storekeeper';
  const page=await canonLoadRows(op,filters,taskRole || filters.number ? 500 : 100,actor,taskRole);
  const visible=new Set(page.map(r=>r.id));
  const ids=parsed.data.map(t=>t.id);
  const db=await pool.connect();
  try {
    await db.query('begin');
    const selected=await db.query(`select line_id from line_selection
      where actor_id=$1 and line_id=any($2::uuid[]) order by line_id for update`,[actor,ids]);
    if (selected.rowCount!==ids.length || ids.some(id=>!visible.has(id)))
      throw new Problem(409,'selection_changed','Выбор изменился. Обновите список заданий.');
    await db.query('select id from line where id=any($1::uuid[]) order by id for update',[ids]);
    await oneOrder(db,ids);
    for (const t of parsed.data)
      await applyTransfer(db,c,actor,t.id,{taskId:t.taskId,version:t.version,action:'seen'});
    await db.query('commit');
  } catch(e) {
    await db.query('rollback');
    if (e instanceof Problem) return problemResponse(c,e);
    throw e;
  } finally { db.release(); }
  return c.html(await linesPanel(op,filters,'storekeeper',actor,
    'Просмотрено заданий · '+ids.length+'. Перемещение подтвердите отдельно в каждой карточке.'));
}
