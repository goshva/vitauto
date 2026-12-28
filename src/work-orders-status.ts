import {finishDocument} from './finish-document.ts';
import { createRoute, z } from '@hono/zod-openapi';
import type { PoolClient } from 'pg';
import { addMove,lockNomenclatures,reservedOf } from './stock-moves.ts';
import { pendingMessage } from './zone-tasks.ts';
import { guard, actorOf } from './auth.ts';
import { pool } from './db.ts';
import { Problem, problemResponse } from './problem.ts';
import { createApi } from './api.ts';
import { uuid } from './domain/uuid.ts';
import { WORK_ORDER_STATES, checkWorkOrderTransition } from './domain/work-order-state.ts';
import { checkAuthor } from './domain/document-rights.ts';
import { loadOrProblem } from './work-orders-flow.ts';
import { record } from './audit.ts';

// Перевод состояния заказ-наряда: в работу и закрытие (G9).
//
// Вынесено из `work-orders-flow.ts`: добавление исполнителя (Q3) добавило
// проверку и параметр, и файл перевалил за 200 строк.

export const workOrdersStatus = createApi();

// --- POST /work-orders/{id}/transition — перевод состояния ---------------------------

workOrdersStatus.openapi(createRoute({
  method: 'post',
  path: '/work-orders/{id}/transition',
  tags: ['repair'],
  summary: 'Перевести заказ-наряд: в работу / закрыть (G9)',
  request: {
    params: z.object({ id: uuid }),
    body: { content: { 'application/json': { schema: z.object({
      to: z.enum(['in_work', 'closed']),
    }) } } },
  },
  responses: {
    200: { description: 'Состояние изменено', content: { 'application/json': { schema: z.object({
      id: uuid, status: z.string(), lines: z.number().int(),
    }) } } },
    404: { description: 'Заказ-наряд не найден' },
    409: { description: 'Недопустимый переход' },
  },
}), async (c) => {
  const { id } = c.req.valid('param');
  const { to } = c.req.valid('json');
  const noRight = guard(c, 'work.execute');
  if (noRight) return problemResponse(c, noRight);


  const loaded = await loadOrProblem(id);
  if ('problem' in loaded) return problemResponse(c, loaded.problem);

  const denial = checkWorkOrderTransition(loaded.head!.status, to);
  if (denial) return problemResponse(c, new Problem(409, 'bad_transition', denial));

  const client = await pool.connect();
  try {
    await client.query('begin');
    // `closed_at` — ДАТА ПРИЗНАНИЯ выручки ремонта: у наряда нет отгрузки, и без этой
    // отметки его работы и запчасти не попадают в отчёт о прибыли (docs/fix-plan.md §1).
    //
    // И ЭТО ЖЕ — ЗАХВАТ СОСТОЯНИЯ: предусловие `status = $3` не даёт закрыть наряд
    // дважды (двойное списание запчастей и двойная выручка). Проверка выше даёт понятный
    // текст отказа, но от гонки защищает только предусловие (находка B4 аудита).
    const claimed = await client.query(
      `update work_order
          set status = $2, version = version + 1, updated_at = now(),
              closed_at = case when $2 = 'closed' then now() else null end
        where id = $1 and status = $3
        returning id`,
      [id, to, loaded.head!.status],
    );
    if (claimed.rowCount === 0) {
      await client.query('rollback');
      return problemResponse(c, new Problem(409, 'version_conflict',
        `Наряд изменили одновременно: состояние уже не «${loaded.head!.status}». `
        + 'Перечитайте наряд и повторите.'));
    }

    const lineStatus = WORK_ORDER_STATES[to].lineStatus;
    const lines = lineStatus
      ? await client.query(
          `update line set status = $2, version = version + 1, updated_at = now()
            where work_order_id = $1 and not deleted`,
          [id, lineStatus],
        )
      : { rowCount: 0 };

    // Автосписание запчастей (Q4). Делается В ТОЙ ЖЕ транзакции, что и закрытие:
    // иначе наряд закрыт, а запчасть на складе числится — ровно то расхождение,
    // из-за которого ручное списание «забывается».
    if (to==='closed' && (await client.query(`select 1 from zone_task t join line l on l.id=t.line_id
        where l.work_order_id=$1 and t.done_at is null`,[id])).rowCount) {
      await client.query('rollback');
      return problemResponse(c,new Problem(409,'transfer_pending',pendingMessage));
    }
    const written = to === 'closed' ? await writeOffParts(client, id, actorOf(c)) : 0;

    if(to==='closed') await finishDocument(c,client,'work_order_id',id);
    await client.query('commit');

    // Журнал: переход наряда — отдельный вид действия, как `transition` у строки.
    // Без него на вопрос «кто закрыл наряд» журнал не отвечает.
    await record(c, {
      entity: 'work_order', entityId: id, action: 'transition', field: 'status',
      oldValue: loaded.head!.status, newValue: to,
      details: { lines: lines.rowCount ?? 0, writtenOff: written },
    });
    return c.json({ id, status: to, lines: lines.rowCount ?? 0, writtenOff: written }, 200);
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
});

/**
 * Списывает запчасти закрытого наряда и возвращает число списанных.
 *
 * Списываются только ЗАПЧАСТИ: у работы тоже бывает номенклатура, но её нормо-часы
 * не пусты, и списывать услугу со склада нельзя — она не лежит на складе.
 *
 * Место списания берётся ИЗ ОСТАТКА, а не из строки наряда: строка не знает, откуда
 * возьмут деталь. Если списать «в никуда» (warehouse_id = null), остаток разъедется
 * на две строки — «4 на складе» и «−1 неизвестно где», — и кладовщик увидит товар
 * там, где его уже нет.
 *
 * Отбор идёт по строкам наряда, а не по остатку: списываем ровно заказанное.
 * Недостача остатка — отдельный вопрос кладовщика, и молча урезать количество
 * здесь значило бы её скрыть.
 */
async function writeOffParts(
  client: PoolClient,
  workOrderId: string,
  actor: { userId: string | null; role: string | null },
): Promise<number> {
  const parts = await client.query(
    `select l.id, l.nomenclature_id, l.quantity,l.warehouse_id,l.cell_id,l.batch_id,
      exists(select 1 from zone_task t where t.line_id=l.id and t.done_at is not null) as transferred
       from line l
      where l.work_order_id = $1 and not l.deleted
        and l.nomenclature_id is not null
        and l.norm_hours is null
        and not exists (select 1 from stock_move sm
                         where sm.line_id = l.id and sm.kind = 'write_off')`,
    [workOrderId],
  );

  const rows = parts.rows as {
    id: string; nomenclature_id: string; quantity: string;
    transferred:boolean; warehouse_id:string;cell_id:string;batch_id:string|null;
  }[];

  await lockNomenclatures(client,rows.map(r=>r.nomenclature_id));
  for (const p of rows) {
    if (p.transferred) {
      const held = await reservedOf(client,p.id);
      const ok = await client.query(`select 1 from stock_balance where nomenclature_id=$1
        and warehouse_id=$2 and cell_id=$3 and batch_id is not distinct from $4
        and reserved >= $5 and on_hand-reserved+$5 >= $6`,
        [p.nomenclature_id,p.warehouse_id,p.cell_id,p.batch_id,held,p.quantity]);
      if (!ok.rowCount) throw new Problem(409,'shortage','Проверьте остаток в ячейке выдачи по заказ-наряду.');
      const at = {nomenclatureId:p.nomenclature_id,warehouseId:p.warehouse_id,cellId:p.cell_id,
        batchId:p.batch_id,lineId:p.id,workOrderId};
      if (held>0) {
        // W1-04: списание по наряду гасит резерв ЭТОЙ строки (p.id однозначен) и
        // только владельцем резерва; чужой резерв не списывается молча при выдаче.
        const owner = await client.query<{ author_id: string | null }>(
          `select author_id from stock_move
             where line_id = $1 and kind = 'reserve' and nomenclature_id = $2
            order by created_at desc limit 1`,
          [p.id, p.nomenclature_id],
        );
        if (!owner.rowCount || !owner.rows[0]?.author_id) {
          // Исторический резерв без владельца не снимается «по строке»: его не
          // списывает и выдача — остаётся до разбора (ТЗ: снимать только владельцу).
          throw new Problem(409,'reserve_owner','Резерв строки без владельца: выдача по наряду его не снимает. Разберите запись в отчёте.');
        }
        const denial = checkAuthor(actor, owner.rows[0]?.author_id ?? null);
        if (denial) throw new Problem(409,'reserve_owner','Резерв строки держит другой пользователь: выдача его не снимает.');
        await addMove(client,{...at,kind:'unreserve',quantity:held});
      }
      await addMove(client,{...at,kind:'write_off',quantity:p.quantity,comment:'Списание по заказ-наряду'});
      continue;
    }
    // Откуда списываем: место с наибольшим остатком. Если остатка нет вовсе,
    // списание всё равно проходит — недостача должна быть ВИДНА, а не скрыта
    // отказом «нечего списывать».
    const place = await client.query(
      `select warehouse_id, cell_id, batch_id from stock_balance
        where nomenclature_id = $1 and on_hand > 0
        order by on_hand desc limit 1`,
      [p.nomenclature_id],
    );
    const at = (place.rows[0] ?? {}) as { warehouse_id?: string; cell_id?: string; batch_id?: string };

    await client.query(
      `insert into stock_move (nomenclature_id, warehouse_id, cell_id, batch_id,
                               line_id, work_order_id, kind, quantity, comment)
       values ($1, $2, $3, $4, $5, $6, 'write_off', $7, 'Списание по заказ-наряду')`,
      [p.nomenclature_id, at.warehouse_id ?? null, at.cell_id ?? null, at.batch_id ?? null,
        p.id, workOrderId, p.quantity],
    );
  }

  return rows.length;
}
