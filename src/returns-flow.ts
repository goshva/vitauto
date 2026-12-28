import {finishDocument} from './finish-document.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { pool } from './db.ts';
import {advanceReceiptReturn} from './receipt-return.ts';
import {issueReturn} from './return-items.ts';
import { guard,userIdOf } from './auth.ts';
import { Problem, problemResponse } from './problem.ts';
import { scheduleTransfer } from './zone-tasks.ts';
import { returnStock } from './doc-stock.ts';
import { createApi } from './api.ts';
import { uuid } from './domain/uuid.ts';
import {
  RETURN_STATUSES,
  RETURN_STATES,
  checkReturnTransition,
} from './domain/return-state.ts';
import { checkDocAuthor } from './doc-author.ts';
import { record } from './audit.ts';

type ReturnStatus = (typeof RETURN_STATUSES)[number];

// Движение возврата: принять на склад (K6), передать поставщику (M16), закрыть (P3).
// Вынесено из `returns.ts`: файл перевалил за 300 строк при лимите 200.
//
// Строки возврата переходят ВМЕСТЕ с документом. Иначе товар «застревает» в статусе
// возврата при закрытом документе — расхождение, которое находят на складе, а не в тесте.

export const returnsFlow = createApi();

interface ReturnHead {
  id: string;
  number: string | null;
  status: string;
}

/** Возврат по идентификатору, либо 404. */
export async function loadReturn(id: string): Promise<ReturnHead> {
  const r = await pool.query<ReturnHead>(
    `select id, number, status from return_order where id = $1 and deleted_at is null`,
    [id],
  );
  if (r.rowCount === 0) throw new Problem(404, 'not_found', `Возврат ${id} не найден`);
  return r.rows[0]!;
}

/** Переход состояния: общий обработчик для трёх операций. */
function addTransition(path: string, to: ReturnStatus, title: string, summary: string): void {
  returnsFlow.openapi(createRoute({
    method: 'post',
    path,
    tags: ['returns'],
    summary: title,
    request: { params: z.object({ id: uuid }) },
    responses: {
      200: { description: 'Состояние изменено', content: { 'application/json': { schema: z.object({
        id: uuid, status: z.string(), lines: z.number().int(),
      }) } } },
      404: { description: 'Возврат не найден' },
      409: { description: 'Недопустимый переход' },
    },
  }), async (c) => {
    const denialAccess = guard(c, 'return.create');
    if (denialAccess) return problemResponse(c, denialAccess);
    const { id } = c.req.valid('param');

    let head: ReturnHead;
    try {
      head = await loadReturn(id);
    } catch (e) {
      if (e instanceof Problem) return problemResponse(c, e);
      throw e;
    }

    const denial = checkReturnTransition(head.status, to);
    if (denial) return problemResponse(c, new Problem(409, 'bad_transition', `${summary}: ${denial}`));

    const client = await pool.connect();
    try {
      await client.query('begin');

      // Оба связанных документа блокируем в одном порядке.
      const linked=await client.query(`select id,source_return_id,kind from return_order
        where deleted_at is null and (id=$1 or source_return_id=$1 or id=(select source_return_id from return_order where id=$1))
        order by id for update`,[id]);
      const current=linked.rows.find(x=>x.id===id);
      if(!current) throw new Problem(409,'gone','Документ уже удалён.');
      let source=current.source_return_id??id;
      // Предусловие в самом UPDATE: проверка выше даёт понятный текст, но от гонки
      // защищает только это (находка B4 аудита).
      const claimed = await client.query(
        `update return_order set status = $2, version = version + 1, updated_at = now()
          where id = $1 and status = $3 and deleted_at is null
          returning id`,
        [id, to, head.status],
      );
      if (claimed.rowCount === 0) {
        await client.query('rollback');
        return problemResponse(c, new Problem(409, 'version_conflict',
          `Возврат изменили одновременно: состояние уже не «${head.status}». `
          + 'Перечитайте документ и повторите.'));
      }

      if(current.kind==='supplier' && !current.source_return_id){
        if(to==='accepted' || (to==='closed' && head.status!=='to_supplier'))
          throw new Problem(409,'pending_issue','Сначала подтвердите передачу поставщику.');
        await advanceReceiptReturn(c,client,id,to==='closed');
        await client.query('commit');
        return c.json({id,status:to,lines:1},200);
      }

      // ПРИЁМ ВОЗВРАТА ПРИХОДУЕТ ТОВАР (K6) — общим модулем (находка D6).
      if (to === 'accepted') {
        const moved = await returnStock(client, id, head.number ?? '',userIdOf(c));
        if(!moved)throw new Problem(409,'no_items','Нет строк возврата.');
        if (moved === -1) {
          await client.query('rollback');
          return problemResponse(c, new Problem(409, 'not_shipped',
            'По этой строке нет фактической отгрузки: принимать нечего.'));
        }
        if (moved === -3) {
          await client.query('rollback');
          return problemResponse(c, new Problem(409, 'missing_nomenclature', 'Есть строка без номенклатуры.'));
        }
        if (moved === -2) {
          await client.query('rollback');
          return problemResponse(c, new Problem(409, 'return_exceeds_shipped',
            'Возврат превышает фактически отгруженное количество (с учётом прежних возвратов).'));
        }
      }
      if(to==='to_supplier')source=await issueReturn(client,id,userIdOf(c));
      if(to==='closed' && linked.rows.length>1){
        if(head.status!=='to_supplier')throw new Problem(409,'pending_issue','Сначала выполните передачу поставщику.');
        await client.query("update return_order set status='closed',version=version+1,updated_at=now() where id=any($1::uuid[]) and status='to_supplier'",[linked.rows.map(r=>r.id)]);
      }
      const lines = await client.query(
        `update line set status = case when $2='closed' and exists (
          select 1 from line_view v where v.id=line.id and v."shippedQty">v."returnedQty"
        ) then coalesce((select prior_status from return_item where return_id=$1 and line_id=line.id),'shipped')
          else $2 end, version = version + 1, updated_at = now()
          where return_id = $1 and not deleted returning id,process_id,process_step`,
        [source, RETURN_STATES[to].lineStatus],
      );
      if (to==='accepted') for (const l of lines.rows) if (l.process_id && l.process_step)
        await scheduleTransfer(c,client,l.id,l.process_id,l.process_step,['K6','M16']);
      if(to==='closed') await finishDocument(c,client,'return_id',source);
      await client.query('commit');
      return c.json({ id, status: to, lines: lines.rowCount ?? 0 }, 200);
    } catch (e) {
      await client.query('rollback');
      throw e;
    } finally {
      client.release();
    }
  });
}

addTransition('/returns/{id}/accept', 'accepted', 'Принять возврат на склад (K6)',
  'Приём возврата на склад');
addTransition('/returns/{id}/supplier', 'to_supplier', 'Передать возврат поставщику (M16)',
  'Передача возврата поставщику');
addTransition('/returns/{id}/close', 'closed', 'Закрыть возврат (P3)',
  'Закрытие возврата');

// --- DELETE /returns/{id} — отмена оформленного возврата -----------------------------

returnsFlow.openapi(createRoute({
  method: 'delete',
  path: '/returns/{id}',
  tags: ['returns'],
  summary: 'Отменить возврат (мягкое удаление)',
  request: { params: z.object({ id: uuid }) },
  responses: {
    200: { description: 'Возврат отменён', content: { 'application/json': { schema: z.object({
      id: uuid, released: z.number().int(),
    }) } } },
    404: { description: 'Возврат не найден' },
    409: { description: 'Закрытый возврат отменить нельзя' },
  },
}), async (c) => {
  const noRight = guard(c, 'data.delete');
  if (noRight) return problemResponse(c, noRight);

  const { id } = c.req.valid('param');
  // Право ПО АВТОРУ (БТ п. 20): «документ редактирует тот, кто его создал».
  // После стражи права на действие: «нельзя удалять вообще» и «нельзя удалять
  // чужое» — разные отказы, и первый обязан срабатывать первым.
  const authorDenial = await checkDocAuthor(c, 'return_order', id);
  if (authorDenial) return problemResponse(c, authorDenial);

  let head: ReturnHead;
  try {
    head = await loadReturn(id);
  } catch (e) {
    if (e instanceof Problem) return problemResponse(c, e);
    throw e;
  }

  if (head.status === 'closed') {
    return problemResponse(c, new Problem(409, 'bad_transition',
      'Закрытый возврат отменить нельзя: товар уже принят или отгружен поставщику.'));
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    const locked=await client.query("select id from return_order where id=$1 and status='new' and deleted_at is null for update",[id]);
    if(!locked.rowCount)throw new Problem(409,'posted_return','Отмена возможна только до приёмки.');
    // Строки возвращаются в «Отгружен»: товар физически у клиента, и это
    // единственный статус, из которого возврат оформляют заново (N3).
    const lines = await client.query(
      `update line set return_id = null, status = coalesce((select prior_status from return_item ri where ri.return_id=$1 and ri.line_id=line.id),'shipped'), version = version + 1, updated_at = now()
        where return_id = $1 and not deleted`,
      [id],
    );
    await client.query(
      `update return_order set deleted_at = now(), version = version + 1 where id = $1`,
      [id],
    );
    await client.query('commit');

    // Журнал: удаление должно быть видно. `author_id` говорит, кто СОЗДАЛ;
    // до этой правки ддокументкумент исчезал из списков бесследно.
    await record(c, {
      entity: 'return_order', entityId: id, action: 'delete',
      comment: 'документ удалён',
    });
    return c.json({ id, released: lines.rowCount ?? 0 }, 200);
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
});
