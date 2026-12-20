import { customerReceiptStep } from './domain/step-move.ts';
import { oneOrder } from './order-scope.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { createApi } from './api.ts';
import { pool } from './db.ts';
import { Problem, problemResponse } from './problem.ts';
import { STATUSES, statusTitle } from './domain/status.ts';
import { notifyStatus } from './notices.ts';
import { checkTransition, requiresSignedOriginal } from './domain/transition.ts';
import { uuid } from './domain/uuid.ts';
import { loadLine } from './lines-fields.ts';
import { record } from './audit.ts';
import { userIdOf, roleOf, actorOf } from './auth.ts';
import { reserveManual,routeReservedLine } from './reserve.ts';
import {logReserve,releaseLogged} from './line-reservation.ts';
import {reservedOf} from './stock-moves.ts';
import { checkLineOrderAuthor } from './domain/document-rights.ts';

// Переход процесса и отметка строки. Вынесено из `lines-mutations.ts` (было 211 строк).
//
// Переход применяется к ОТМЕЧЕННЫМ строкам и по каждой пропущенной сообщает причину.
// В legacy строка попадала в `skipped` без причины, и оператор видел
// «Обработано 0 из 1», не понимая, что делать (C21).

export const transitions = createApi();

const TransitionBody = z.object({
  to: z.string().min(1),
  lineId: uuid.optional(),
});

const transitionRoute = createRoute({
  method: 'post',
  path: '/lines/transition',
  tags: ['lines'],
  summary: 'Переход процесса по отмеченным строкам',
  request: { body: { content: { 'application/json': { schema: TransitionBody } } } },
  responses: {
    200: { description: 'Итог обработки', content: { 'application/json': { schema: z.object({
      processed: z.number(), total: z.number(), skipped: z.array(z.string()),
    }) } } },
    400: { description: 'Неизвестный переход' },
    409: { description: 'Нет отмеченных строк' },
  },
});

transitions.openapi(transitionRoute, async (c) => {
  const { to, lineId } = c.req.valid('json');

  if (!STATUSES.includes(to as (typeof STATUSES)[number])) {
    return problemResponse(c, new Problem(400, 'bad_request',
      `Неизвестный статус «${to}». Допустимые: ${STATUSES.join(', ')}`, 'to'));
  }

  // ВСЁ В ОДНОЙ ТРАНЗАКЦИИ. Раньше блокировка `for update` стояла в одиночном запросе
  // (снималась сразу), а на каждую строку шли отдельные запросы из пула: падение посреди
  // цикла оставляло часть строк переведёнными, отметки — стоящими, и следа в журнале не
  // было (находка B3 аудита). Теперь строки блокируются до конца транзакции, а журнал и
  // уведомления пишутся в неё же.
  const client = await pool.connect();
  try {
    await client.query('begin');

    const marked = await client.query<{
      id: string; process_id:string|null; process_step:number|null; status: string; signed_original: boolean; name: string;
      customer_order_id: string | null; nomenclature_id: string | null; quantity: string | null;
    }>(
      `select l.id, l.process_id, l.process_step, l.status, coalesce(l.signed_original, false) as signed_original,
              coalesce(f.fact_name, l.id::text) as name, l.customer_order_id,
              l.nomenclature_id, l.quantity::text as quantity
         from line l
         left join line_fact f on f.id = l.id
        where not l.deleted and (case when $1::uuid is null then exists
          (select 1 from line_mark m where m.id=l.id and m.marked and m.marked_by_id=$2) else l.id=$1 end)
        order by l.order_date, l.id
        for update of l`, [lineId ?? null,userIdOf(c)],
    );

    if (marked.rowCount === 0) {
      await client.query('rollback');
      return problemResponse(c, new Problem(409, 'nothing_marked',
        'Нет отмеченных строк. Отметьте строки в списке и повторите.'));
    }

    if (roleOf(c)!=='storekeeper' || !['assembly','ready_to_ship','acceptance','shipped','to_stock','return'].includes(to)) {
      for (const row of marked.rows) {
        const denied=await checkLineOrderAuthor(client,actorOf(c),row.id);
        if(denied) throw denied;
      }
    }
    await oneOrder(client,marked.rows.map(l=>l.id));
    if(['reserve','cancelled','refused'].includes(to)){
      const closed=await client.query("select id from customer_order where id=any($1::uuid[]) and status in ('cancelled','refused','closed')",[marked.rows.map(r=>r.customer_order_id)]);
      if(closed.rowCount) throw new Problem(409,'order_closed','Заказ уже закрыт или отменён.');
    }
    const pending = new Set((await client.query('select line_id from zone_task where done_at is null')).rows.map(t=>t.line_id));
    const finished = new Set((await client.query("select entity_id from audit_log where entity='line' and field='process_clone' and entity_id=any($1::uuid[])",[marked.rows.map(l=>l.id)])).rows.map(r=>r.entity_id));
    const skipped: string[] = [];
    let processed = 0;
    // Итог резерва — оператору (ФТ v11: показывать результат частичного резерва).
    let reservedQty = 0;
    let backordered = 0;

    for (const line of marked.rows) {
      if (to==='shipped' && line.process_id!=='delivery_split') {
        skipped.push(line.name+' — подтвердите отгрузку по ведомости на K5.');
        continue;
      }
      if (to==='closed' && customerReceiptStep(line.process_id,line.process_step)) {
        skipped.push(line.name+' — менеджер должен отметить получение клиентом в карточке строки.');
        continue;
      }
      if (line.process_id==='virtual_buy' && to==='paid') {
        skipped.push(line.name+' — подтвердите виртуальную закупку в карточке.');
        continue;
      }
      if (finished.has(line.id)) { skipped.push(line.name+' — процесс завершён, работа продолжается в новой строке'); continue; }
      if (pending.has(line.id)) { skipped.push(line.name+' — ожидается перемещение кладовщиком'); continue; }
      const denial = checkTransition(to, line.status);
      if(to==='assembly' && line.status==='reserve' && await reservedOf(client,line.id)!==Number(line.quantity)){
        skipped.push(line.name+' — для комплектации требуется полный резерв строки.');
        continue;
      }
      if (denial) {
        // Конкретная причина вместо молчаливого пропуска (C21).
        skipped.push(`${line.name}: ${denial}`);
        continue;
      }
      if (requiresSignedOriginal(to, line.status) && !line.signed_original) {
        skipped.push(`${line.name}: не отмечено «Документ подписан оригинал»`);
        continue;
      }

      // РЕЗЕРВ СВЕРЯЕТСЯ С ОСТАТКОМ (ФТ v10, находка D1). Правило и расчёт живут в
      // `reserve.ts`: обработчик остаётся про порядок шагов, а не про склад.
      if (to === 'reserve') {
        const r = await reserveManual(client,
          { id: line.id, name: line.name, nomenclature_id: line.nomenclature_id, quantity: line.quantity },
          userIdOf(c));
        if (!r.ok) { skipped.push(r.reason!); continue; }
        reservedQty += r.reservedQty;
        await routeReservedLine(client,line.id);
        await logReserve(c,client,line.id,0,r.reservedQty,'Поставлен резерв');
        await record(c, { entity: 'line', entityId: line.id, action: 'transition',
          field: 'status', oldValue: line.status, newValue: to }, client);
        if (!lineId) await client.query(`update line_mark set marked = false where id = $1`, [line.id]);
        await notifyStatus(line.id, to, line.customer_order_id, client, roleOf(c));
        processed++;
        continue;
      }
      if (line.nomenclature_id && ((line.status==='reserve' && to!=='assembly') || ['cancelled','refused'].includes(to))) {
        await releaseLogged(c,client,line.nomenclature_id,line.id,'Снятие резерва при переходе в '+statusTitle(to));
      }

      await client.query(
        `update line set status = $2, to_order=false,
           process_step=case when process_id='stock' and process_step=4 and $2='assembly' then 5 else process_step end,
           assembly_sent_at = case when $2='assembly' then coalesce(assembly_sent_at,now()) else assembly_sent_at end,
           version = version + 1, updated_at = now() where id = $1`,
        [line.id, to],
      );
      // Журнал: смена состояния — не правка поля, поэтому отдельный вид действия.
      // «Кто перевёл строку в „Заказан“» — второй вопрос после «кто изменил цену».
      await record(c, {
        entity: 'line', entityId: line.id, action: 'transition',
        field: 'status', oldValue: line.status, newValue: to,
      }, client);
      if (!lineId) await client.query(`update line_mark set marked = false where id = $1`, [line.id]);
      // Уведомление АРМ (ФТ v2 п. 17): роль-адресат берётся из карты процессов.
      await notifyStatus(line.id, to, line.customer_order_id, client);
      processed++;
    }

    // Ничего не перешло — это ОШИБКА, а не успех.
    //
    // В legacy «Обработано 0 из 1» выглядело как успешный ответ: оператор нажимал
    // кнопку, получал 200 и не понимал, почему строка не двинулась (C21). Причины
    // уже собраны в `skipped` — отдаём их в отказе, и откатываем транзакцию: иначе
    // остались бы снятые отметки и уведомления о переходах, которых не было.
    if (processed === 0) {
      await client.query('rollback');
      return problemResponse(c, new Problem(409, 'nothing_transitioned',
        `Ни одна строка не перешла в «${statusTitle(to)}». ${skipped.join('; ')}`, 'to'));
    }

    await client.query('commit');
    return c.json({ processed, total: marked.rowCount!, skipped, reservedQty, backordered }, 200);
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
});

const markRoute = createRoute({
  method: 'post',
  path: '/lines/{id}/mark',
  tags: ['lines'],
  summary: 'Отметить или снять отметку',
  request: {
    params: z.object({ id: uuid }),
    body: { content: { 'application/json': { schema: z.object({ marked: z.boolean() }) } } },
  },  responses: {
    200: { description: 'Отметка применена', content: { 'application/json': { schema: z.object({
      marked: z.boolean(), markedCount: z.number(),
    }) } } },
    404: { description: 'Строка не найдена' },
  },
});

transitions.openapi(markRoute, async (c) => {
  const { id } = c.req.valid('param');
  const { marked } = c.req.valid('json');

  await loadLine(id); // 404, если строки нет

  await pool.query(
    `insert into line_mark (id, marked, marked_by_id) values ($1, $2, $3)
     on conflict (id) do update set marked = excluded.marked, marked_by_id=excluded.marked_by_id`,
    [id, marked,userIdOf(c)],
  );

  const n = await pool.query<{ n: string }>(`select count(*)::text as n from line_mark where marked and marked_by_id=$1`,[userIdOf(c)]);
  return c.json({ marked, markedCount: Number(n.rows[0]!.n) }, 200);
});
