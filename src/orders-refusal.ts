import {actorOf} from './auth.ts';
import {checkOrderAuthor} from './domain/document-rights.ts';
import {releaseLogged} from './line-reservation.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { pool } from './db.ts';
import { Problem } from './problem.ts';
import { createApi } from './api.ts';
import { uuid } from './domain/uuid.ts';

// Отказ клиента (ФТ v2 п. 15) — отдельный модуль, и не только по размеру.
//
// Решение заказчика (14.11.2026): «Отменён»/«Отказался» — это состояние ЗАКАЗА.
// Клиент отказывается от заказа ЦЕЛИКОМ, и это событие другого рода, чем правка
// документа: оно не меняет ни одной строки заказа, а фиксирует сам факт отказа.
//
// Вынесено из `orders-edit.ts` ещё и потому, что тот перешёл предел 200 строк из
// §12 задания — архитектурный гейт поймал это сам.

export const ordersRefusal = createApi();

// --- POST /orders/{id}/refuse — отказ клиента (ФТ v2 п. 15) --------------------------
//
// Решение заказчика (14.11.2026): «Отменён»/«Отказался» — это состояние ЗАКАЗА.
// Клиент отказывается от заказа ЦЕЛИКОМ, а не от отдельной позиции, и одно событие
// на шапке честнее десятка состояний на строках.
//
// Состояния строк при этом НЕ переписываются: строка остаётся там, где её застал
// отказ, и склад видит, докуда дошёл товар. Иначе «отгружен» превратилось бы в
// «отменён», и вопрос «где железо» остался бы без ответа.

const REFUSAL_STATES = ['cancelled', 'refused'] as const;

ordersRefusal.openapi(createRoute({
  method: 'post',
  path: '/orders/{id}/refuse',
  tags: ['orders'],
  summary: 'Отказ клиента: состояние ЗАКАЗА (ФТ v2 п. 15)',
  request: {
    params: z.object({ id: uuid }),
    body: { content: { 'application/json': { schema: z.object({
      to: z.enum(REFUSAL_STATES).describe('cancelled — до выдачи, refused — при получении'),
      reason: z.string().optional().describe('Причина отказа со слов клиента'),
    }) } } },
  },
  responses: {
    200: { description: 'Отказ зафиксирован', content: { 'application/json': { schema: z.object({
      id: uuid, status: z.string(), lines: z.number().int(),
      /** Строки, которые уже уехали: их состояние не переписываем. */
      shipped: z.number().int(),
    }) } } },
    400: { description: 'Недопустимое состояние отказа' },
    404: { description: 'Заказ не найден' },
    409: { description: 'Заказ уже закрыт или уже отменён' },
  },
}), async (c) => {
  const { id } = c.req.valid('param');
  const { to, reason } = c.req.valid('json');

  const db=await pool.connect();
  try {
    await db.query('begin');
    const {rows:[order]}=await db.query('select status,author_id from customer_order where id=$1 and deleted_at is null for update',[id]);
    if(!order) throw new Problem(404,'not_found','Заказ не найден.');
    const denied=checkOrderAuthor(actorOf(c),order.author_id);
    if(denied) throw denied;
    if(order.status==='closed') throw new Problem(409,'order_closed','Заказ закрыт.');
    if(REFUSAL_STATES.includes(order.status)) throw new Problem(409,'already_refused','Заказ уже в состоянии отказа.');
    const {rows}=await db.query('select id,status,nomenclature_id from line where customer_order_id=$1 and not deleted order by nomenclature_id,id for update',[id]);
    for(const row of rows) if(row.nomenclature_id)
      await releaseLogged(c,db,row.nomenclature_id,row.id,'Отказ от заказа');
    await db.query(`update customer_order set status=$2,refused_at=now(),refusal_reason=$3,
      version=version+1,updated_at=now() where id=$1`,[id,to,reason??null]);
    await db.query('commit');
    return c.json({id,status:to,lines:rows.length,shipped:rows.filter(r=>['shipped','closed'].includes(r.status)).length},200);
  } catch(e) {await db.query('rollback');throw e;} finally {db.release();}
});
