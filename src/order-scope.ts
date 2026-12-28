import type { Pool, PoolClient } from 'pg';
import { Problem } from './problem.ts';
import { pool } from './db.ts';
import { finalSql } from './domain/final-line.ts';

const mixed = () => new Problem(409,'different_orders','Выберите строки одного заказа. Чтобы сменить заказ, снимите текущий выбор.');

export async function oneOrder(db:PoolClient|Pool, ids:string[]) {
  const {rows} = await db.query<{order_key:string;n:number}>(`
    select order_key,count(*)::int n from line_order_scope
    where id=any($1::uuid[]) group by order_key`,[ids]);
  if (rows.length!==1 || rows[0]!.n!==new Set(ids).size) throw mixed();
  return rows[0]!;
}

// После блокировки строк проверяем состав исходного заказа.
export async function lockOrder(db:PoolClient, ids:string[], expected?:string) {
  const {order_key:key} = await oneOrder(db,ids);
  await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[key]);
  const {rows:[state]} = await db.query(`select
      count(*) filter(where not ${finalSql()} or l.id=any($2::uuid[]))::int as total,
      count(*) filter(where l.id=any($2::uuid[]))::int as selected
    from line_order_scope o join line l on l.id=o.id where o.order_key=$1`,[key,ids]);
  if (state.selected!==ids.length) throw mixed();
  if (expected && expected!==[key,state.total].join('/'))
    throw new Problem(409,'order_changed','Состав заказа изменился. Обновите список и проверьте выбор.');
  return key;
}

export async function selectInOrder(actor:string,ids:string[],operation:string,openedOrder?:string,visible?:Set<string>) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    await db.query('select pg_advisory_xact_lock(hashtextextended($1,1))',[actor]);
    const valid=await db.query(`select id,${finalSql()} as finished from line l
      where id=any($1::uuid[]) and (operation=$2 or ($2='all' and operation in ('sale','purchase'))) and not deleted order by id for update`,[ids,operation]);
    if (valid.rowCount!==new Set(ids).size) throw mixed();
    if (valid.rows.some(r=>r.finished))
      throw new Problem(409,'line_finished','Процесс завершён. Строка доступна для просмотра.');
    await db.query(`delete from line_selection s using line l where s.actor_id=$1
      and l.id=s.line_id and ${finalSql()}`,[actor]);
    if (visible) {
      if (ids.some(id=>!visible.has(id)))
        throw new Problem(409,'queue_changed','Состав списка изменился. Обновите страницу и повторите выбор.');
      // Начинаем новый выбор только при явной отметке и отсутствии видимых отметок.
      // Если проверка заказа ниже не пройдёт, транзакция восстановит прежний выбор.
      await db.query(`delete from line_selection where actor_id=$1 and not exists
        (select 1 from line_selection where actor_id=$1 and line_id=any($2::uuid[]))`,[actor,[...visible]]);
    }
    if (openedOrder) {
      const target=await oneOrder(db,ids);
      if (target.order_key!==openedOrder) throw mixed();
      // Переключаем только временный выбор пользователя и только при явной отметке.
      await db.query(`delete from line_selection s where s.actor_id=$1 and not exists
        (select 1 from line_order_scope o where o.id=s.line_id and o.order_key=$2)`,[actor,openedOrder]);
    } else {
      const old = await db.query(`select s.line_id from line_selection s join line l on l.id=s.line_id
        where s.actor_id=$1 and not l.deleted`,[actor]);
      await oneOrder(db,[...new Set([...ids,...old.rows.map(r=>String(r.line_id))])]);
    }
    await db.query(`insert into line_selection(line_id,actor_id) select unnest($1::uuid[]),$2
      on conflict(line_id,actor_id) do nothing`,[ids,actor]);
    await db.query('commit');
  } catch (e) {
    await db.query('rollback');
    throw e;
  } finally { db.release(); }
}
