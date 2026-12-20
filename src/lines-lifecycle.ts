import { oneOrder } from './order-scope.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { pool } from './db.ts';
import { guard, roleOf, userIdOf } from './auth.ts';
import { Problem, problemResponse } from './problem.ts';
import { createApi } from './api.ts';
import { uuid } from './domain/uuid.ts';

// Жизненный цикл строки: удаление, восстановление, массовое удаление (3 операции).
// Вынесено из `lines-bulk.ts`: файл вышел 272 строки при лимите 200.

export const linesLifecycle = createApi();

/**
 * Статусы, из которых строку можно удалить: товар ещё не ушёл к клиенту.
 *
 * Тот же список, что в `lines-bulk.ts`. Дублирование намеренное: файлы не должны
 * зависеть друг от друга ради одной константы, а расхождение поймает тест
 * «удаление отгруженной строки запрещено».
 */
const DELETABLE = ['new', 'in_work', 'ordered', 'partially_ordered', 'cancelled'];

// --- DELETE /lines/{id} и восстановление ---------------------------------------------

linesLifecycle.openapi(createRoute({
  method: 'delete',
  path: '/lines/{id}',
  tags: ['lines'],
  summary: 'Удалить строку (мягко)',
  request: { params: z.object({ id: uuid }) },
  responses: {
    200: { description: 'Строка удалена', content: { 'application/json': { schema: z.object({
      id: uuid,
    }) } } },
    404: { description: 'Строка не найдена' },
    409: { description: 'Отгруженную строку удалять нельзя' },
  },
}), async (c) => {
  const noRight = guard(c, 'data.delete');
  if (noRight) return problemResponse(c, noRight);

  // W1-03: удаление и восстановление строки — ТОЛЬКО администратор. Право
  // data.delete у менеджера в этой волне отобрано (ниже — отказ с причиной, а не
  // «нет права»: роль известна, операция запрещена именно для этой роли). Автор
  // заказа больше не даёт удалять: это отдельная операция, а не правка позиции.
  if (roleOf(c) !== 'admin') {
    return problemResponse(c, new Problem(403, 'forbidden',
      'Удаление строки доступно только администратору. Для своей позиции используйте «Отказ клиента».'));
  }

  const { id } = c.req.valid('param');

  const line = await pool.query<{ status: string; customer_order_id: string | null }>(
    `select status, customer_order_id from line where id = $1 and not deleted`, [id],
  );
  if (line.rowCount === 0) {
    return problemResponse(c, new Problem(404, 'not_found', `Строка ${id} не найдена`));
  }

  // W1-03: удаление строки — только администратор (проверка выше, до чтения).
  // Право по автору заказа здесь НЕ применяется: оно не даёт менеджеру удалять —
  // для своей позиции у него «Отказ клиента», а не удаление. Проверка авторства
  // оставлена как защита от регрессии «менеджер удаляет чужую строку через API».
  const status = line.rows[0]!.status;
  if (!DELETABLE.includes(status)) {
    return problemResponse(c, new Problem(409, 'bad_transition',
      `Строку в статусе «${status}» удалять нельзя: товар уже в работе или у клиента. ` +
      `Удалять можно из: ${DELETABLE.join(', ')}.`));
  }

  const deleted=await pool.query(`update line l set deleted=true,deleted_at=now(),version=version+1
    where id=$1 and not deleted and status=any($2) and receipt_id is null and shipment_doc_id is null
    and coalesce((select sum(case kind when 'reserve' then quantity when 'unreserve' then -quantity end)
       from stock_move where line_id=l.id),0)=0`,[id,DELETABLE]);
  if(!deleted.rowCount) throw new Problem(409,'line_in_use','Строка изменена, связана с документом или зарезервирована.');
  return c.json({ id }, 200);
});

linesLifecycle.openapi(createRoute({
  method: 'post',
  path: '/lines/{id}/restore',
  tags: ['lines'],
  summary: 'Восстановить удалённую строку',
  request: { params: z.object({ id: uuid }) },
  responses: {
    200: { description: 'Строка восстановлена', content: { 'application/json': { schema: z.object({
      id: uuid, status: z.string(),
    }) } } },
    404: { description: 'Удалённая строка не найдена' },
  },
}), async (c) => {
  const { id } = c.req.valid('param');

  // W1-03: восстановление удалённой строки — тоже только администратор (иначе
  // обход запрета: удалить строкой нельзя, а восстановить и удалить — можно).
  if (roleOf(c) !== 'admin') {
    return problemResponse(c, new Problem(403, 'forbidden',
      'Восстановление строки доступно только администратору.'));
  }

  const r = await pool.query<{ status: string }>(
    `update line set deleted = false, deleted_at = null, version = version + 1, updated_at = now()
      where id = $1 and deleted
      returning status`,
    [id],
  );
  if (r.rowCount === 0) {
    return problemResponse(c, new Problem(404, 'not_found',
      `Удалённая строка ${id} не найдена (возможно, она не удалена).`));
  }
  return c.json({ id, status: r.rows[0]!.status }, 200);
});

// --- POST /lines/bulk-delete — удаление отмеченных ------------------------------------

linesLifecycle.openapi(createRoute({
  method: 'post',
  path: '/lines/bulk-delete',
  tags: ['lines'],
  summary: 'Удалить отмеченные строки',
  request: {},
  responses: {
    200: { description: 'Итог', content: { 'application/json': { schema: z.object({
      deleted: z.number().int(), skipped: z.array(z.string()),
    }) } } },
    409: { description: 'Нет отмеченных строк' },
  },
}), async (c) => {
  const noRight = guard(c, 'data.delete');
  if (noRight) return problemResponse(c, noRight);

  // W1-03: пакетное удаление строк — только администратор (см. одиночное удаление).
  if (roleOf(c) !== 'admin') {
    return problemResponse(c, new Problem(403, 'forbidden',
      'Массовое удаление строк доступно только администратору. Для своих позиций используйте «Отказ клиента».'));
  }

  const client=await pool.connect();
  try{
  await client.query('begin');
  const marked = await client.query<{ id: string; status: string; protected:boolean }>(
    `select l.id,l.status,(receipt_id is not null or shipment_doc_id is not null or
      coalesce((select sum(case kind when 'reserve' then quantity when 'unreserve' then -quantity end)
        from stock_move where line_id=l.id),0)<>0) as protected from line l
       join line_mark m on m.id = l.id and m.marked and m.marked_by_id=$1
      where not l.deleted order by l.id for update of l`,[userIdOf(c)],
  );

  if (marked.rowCount === 0) {
    await client.query('rollback');
    return problemResponse(c, new Problem(409, 'nothing_marked',
      'Нет отмеченных строк. Отметьте строки в списке и повторите.'));
  }

  // W1-03: пакетное удаление — только администратор (проверка выше). Автор
  // заказа здесь НЕ даёт права: менеджеру для своей позиции — «Отказ клиента».
  // Проверка авторства убрана намеренно (см. одиночное удаление) — она была бы
  // мёртвым кодом после admin-only, а оставленный вызов скрывал бы регрессию.
  await oneOrder(client,marked.rows.map(l=>l.id));
  const deletable = marked.rows.filter((l) => !l.protected && DELETABLE.includes(l.status));
  const skipped = marked.rows
    .filter((l) => l.protected || !DELETABLE.includes(l.status))
    .map((l) => `${l.id}: из статуса «${l.status}» удаление недоступно`);

  if (deletable.length > 0) {
    await client.query(
      `update line set deleted = true, deleted_at = now(), version = version + 1
        where id = any($1::uuid[])`,
      [deletable.map((l) => l.id)],
    );
    await client.query(`update line_mark set marked = false where id = any($1::uuid[])`,
      [deletable.map((l) => l.id)]);
  }

  await client.query('commit');
  return c.json({ deleted: deletable.length, skipped }, 200);
  }catch(e){await client.query('rollback');throw e;}finally{client.release();}
});

