import { oneOrder } from './order-scope.ts';
import { pool } from './db.ts';

// M4, включая заказ недостающего количества после резерва (K5).
const JOB_FROM = ['new', 'in_work', 'ready_to_ship', 'reserve'];
type Selection = { kind: 'marked' } | { kind: 'personal'; actorId: string };

// API работает с бизнес-отметками, экран — только с выбором текущего пользователя.
// Заказ поставщику оформляется отдельно через POST /supplier-orders.
export async function runSalesJob(selection: Selection) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    const personal = selection.kind === 'personal';
    const join = personal
      ? 'join line_selection m on m.line_id = l.id and m.actor_id = $1'
      : 'join line_mark m on m.id = l.id and m.marked';
    const marked = await db.query<{ id: string; status: string; name: string }>(
      `select l.id, l.status, coalesce(f.fact_name, l.id::text) as name
         from line l ${join}
         left join line_fact f on f.id = l.id
        where not l.deleted
        order by l.order_date, l.id for update of l, m`,
      personal ? [selection.actorId] : [],
    );
    if (!marked.rows.length) {
      await db.query('rollback');
      return null;
    }
    await oneOrder(db,marked.rows.map(l=>l.id));
    const job = await db.query<{ id: string }>(
      "insert into job (kind, state) values ('in_work', 'running') returning id",
    );
    const jobId = job.rows[0]!.id;
    const ids: string[] = [];
    const skipped: string[] = [];
    for (const line of marked.rows) {
      if (JOB_FROM.includes(line.status)) ids.push(line.id);
      else skipped.push(`${line.name}: из статуса «${line.status}» задание не берёт строки`);
    }
    if (ids.length) {
      await db.query(`update line set status = 'ordered', version = version + 1, updated_at = now()
                       where id = any($1::uuid[])`, [ids]);
      if (personal) {
        await db.query('delete from line_selection where actor_id = $1 and line_id = any($2::uuid[])',
          [selection.actorId, ids]);
      } else {
        await db.query('update line_mark set marked = false, marked_by_id = null where id = any($1::uuid[])', [ids]);
      }
    }
    await db.query("update job set state = 'done', processed = true, finished_at = now() where id = $1", [jobId]);
    await db.query('commit');
    return { jobId, state: 'done', processed: ids.length, total: marked.rows.length, skipped };
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally {
    db.release();
  }
}
