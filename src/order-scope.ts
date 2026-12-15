import type { Pool, PoolClient } from 'pg';
import { Problem } from './problem.ts';
import { pool } from './db.ts';

const mixed = () => new Problem(409,'different_orders','Выберите строки одного заказа или подзаказа. Чтобы сменить заказ, снимите текущий выбор.');

export async function oneOrder(db:PoolClient|Pool, ids:string[]) {
  const {rows} = await db.query<{order_key:string;part_no:string;n:number}>(`
    select order_key,part_no,count(*)::int n from line_order_scope
    where id=any($1::uuid[]) group by order_key,part_no`,[ids]);
  if (rows.length!==1 || rows[0]!.n!==new Set(ids).size) throw mixed();
  return rows[0]!;
}

// Вызывается после блокировки строк. Параллельные операции по разным частям
// одного заказа последовательно проверяют оставшийся активный состав.
export async function routePart(db:PoolClient, ids:string[], restart=false, expected?:string) {
  const scope = await oneOrder(db,ids);
  await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[scope.order_key]);
  const {rows:[state]} = await db.query(`select
      count(*) filter(where active and not (id=any($3::uuid[])))::int as remaining,
      count(*) filter(where id=any($3::uuid[]))::int as selected
    from line_order_scope where order_key=$1 and part_no=$2`,[scope.order_key,scope.part_no,ids]);
  if (state.selected!==ids.length) throw mixed();
  if (expected && expected!==[scope.order_key,scope.part_no,state.remaining+ids.length].join('/'))
    throw new Problem(409,'order_changed','Состав заказа изменился. Обновите список и проверьте выбор.');
  const split = state.remaining>0;
  const number:string = split ? (await db.query("select nextval('line_part_number') n")).rows[0].n : scope.part_no;
  if (split && !restart) {
    await db.query(`insert into line_order_part(line_id,part_no)
      select unnest($1::uuid[]),$2 on conflict(line_id) do update set part_no=excluded.part_no`,[ids,number]);
  }
  return {key:scope.order_key,number,split,previous:scope.part_no};
}

export async function selectInOrder(actor:string,ids:string[],operation:string) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    await db.query('select pg_advisory_xact_lock(hashtextextended($1,1))',[actor]);
    const old = await db.query(`select s.line_id from line_selection s join line l on l.id=s.line_id
      where s.actor_id=$1 and not l.deleted`,[actor]);
    const all = [...new Set([...ids,...old.rows.map(r=>String(r.line_id))])];
    if (all.length>500) throw new Problem(409,'selection_limit','За один раз можно выбрать до 500 строк.');
    await oneOrder(db,all);
    const valid = await db.query('select id from line where id=any($1::uuid[]) and operation=$2 and not deleted',[ids,operation]);
    if (valid.rowCount!==new Set(ids).size) throw mixed();
    await db.query(`insert into line_selection(line_id,actor_id) select unnest($1::uuid[]),$2
      on conflict(line_id,actor_id) do nothing`,[ids,actor]);
    await db.query('commit');
  } catch (e) {
    await db.query('rollback');
    throw e;
  } finally { db.release(); }
}
