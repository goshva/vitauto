import {record} from './audit.ts';
import { logReserve } from './line-reservation.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { pool } from './db.ts';
import { Problem, problemResponse } from './problem.ts';
import { createApi } from './api.ts';
import { guard, userIdOf, actorOf } from './auth.ts';
import { reserveAvailable } from './reserve.ts';
import { checkLineOrderAuthor } from './domain/document-rights.ts';
import { uuid } from './domain/uuid.ts';

// «ЗАРЕЗЕРВИРОВАТЬ ДОСТУПНОЕ» (ФТ v11, находка D2).
//
// Такого адреса не было вовсе: кнопка отсутствовала, а аудит получал 404. Отличие от
// перехода в «Резерв» — в поведении при нехватке: обычный резерв отказывает, а это
// действие резервирует доступную часть и ВЫНОСИТ НЕДОСТАТОК ОТДЕЛЬНОЙ СТРОКОЙ
// дозаказа со ссылкой на исходную строку (`line.parent_line_id`).
//
// Автоматическую закупку действие НЕ создаёт: по ФТ v2 п. 3 автосоздание заказа
// поставщику отключено, закупка оформляется кнопкой на рабочем месте снабжения.

const api = createApi();

const body = z.object({
  /** Ограничить обработку одной строкой (кнопка в строке, а не в панели действий). */
  lineId: uuid.optional(),
  selection:z.array(z.object({id:uuid,version:z.number().int().positive()})).min(1).max(500).optional(),
  version: z.number().int().positive().optional(),
  full: z.boolean().optional(),
  expectedQty: z.number().positive().optional(),
  zoneId: uuid.optional().describe('Ограничить резерв доступными ячейками выбранной зоны'),
});

const route = createRoute({
  method: 'post',
  path: '/supply/available',
  tags: ['supply'],
  summary: 'Зарезервировать доступное, недостаток вынести в дозаказ (ФТ v11)',
  request: { body: { content: { 'application/json': { schema: body } } } },
  responses: {
    200: { description: 'Итог частичного резерва', content: { 'application/json': { schema: z.object({
      reserved: z.number().int().describe('Строк, у которых что-то ушло в резерв'),
      reservedQty: z.number().describe('Сколько всего зарезервировано'),
      backordered: z.number().int().describe('Создано строк дозаказа'),
      backorderIds: z.array(z.string()).describe('Идентификаторы строк дозаказа'),
      skipped: z.array(z.string()).describe('Строки, которые не удалось обработать'),
      total: z.number().int().describe('Отмеченных строк всего'),
    }) } } },
    403: { description: 'Нет права на изменение заказа' },
    409: { description: 'Нет выбранных строк или повторное распределение не меняет резерв', content: { 'application/json': { schema: z.any() } } },
  },
});

api.openapi(route, async (c) => {
  const denial = guard(c, 'line.transition');
  if (denial) return problemResponse(c, denial);

  const { lineId,zoneId,version,full,expectedQty,selection } = c.req.valid('json');
  if (selection && (lineId || new Set(selection.map(s=>s.id)).size!==selection.length))
    throw new Problem(409,'invalid_selection','Проверьте состав выбранных строк.');
  if (!userIdOf(c)) throw new Problem(403,'login','Войдите под своей учётной записью.');

  const client = await pool.connect();
  try {
    await client.query('begin');

    const marked = await client.query<{
      id: string; nomenclature_id: string | null; quantity: string | null; status: string;
    }>(
      lineId
        ? `select l.id, l.nomenclature_id, l.quantity::text as quantity, l.status
             from line l
            where l.id = $1 and not l.deleted
              and l.status = 'new'
              and not exists (select 1 from customer_order co where co.id=l.customer_order_id and co.status in ('cancelled','refused'))
              and l.supplier_order_id is null and l.quantity>0 and l.operation='sale'
              and ($2::int is null or l.version=$2)
            for update of l`
        : `select l.id, l.nomenclature_id, l.quantity::text as quantity, l.status
             from line l join line_selection m on m.line_id=l.id and m.actor_id=$1
            where not l.deleted and l.status = 'new'
              and ($2::jsonb is null or (exists (
                select from jsonb_to_recordset($2::jsonb) as sel(id uuid, version int)
                where sel.id=l.id and sel.version=l.version)
                and (l.process_id is null or (l.process_id in ('happy','stock') and l.process_step=3))
                and exists (select from nomenclature n where n.id=l.nomenclature_id and n.kind='good')
              ))
              and not exists (select 1 from customer_order co where co.id=l.customer_order_id and co.status in ('cancelled','refused'))
              and l.supplier_order_id is null and l.quantity>0 and l.operation='sale'
            order by l.order_date, l.id for update of l`,
      lineId ? [lineId,version??null] : [userIdOf(c),selection ? JSON.stringify(selection) : null],
    );

    if(selection && marked.rowCount!==selection.length)
      throw new Problem(409,'reserve_selection_changed','Нужны новые сопоставленные товары без закупки на подборе или без маршрута. Проверьте выбор и обновите строки.');
    if (marked.rowCount === 0) {
      await client.query('rollback');
      return problemResponse(c, new Problem(409, 'nothing_marked',
        lineId
          ? 'Строка не найдена, уже обработана или уже зарезервирована: повторный резерв запрещён.'
          : 'Нет отмеченных строк в состоянии «Новый». Отметьте строки и повторите.'));
    }



    // Право ПО АВТОРУ ЗАКАЗА (W1-02): распределение двигает коммерческое состояние.
    // Отказ по любой строке срывает весь пакет до первого движения (ФТ §2).
    for (const row of marked.rows) {
      const denial = await checkLineOrderAuthor(client, actorOf(c), row.id);
      if (denial) {
        await client.query('rollback');
        return problemResponse(c, denial);
      }
    }

    const unsafe = await client.query(`select l.id from line l join customer_order o on o.id=l.customer_order_id
      where l.id=any($1::uuid[]) and (o.status='closed' or o.deleted_at is not null
      or l.receipt_id is not null or l.shipment_doc_id is not null
      or exists(select 1 from zone_task t where t.line_id=l.id and t.done_at is null)
      or exists(select 1 from stock_move m where m.line_id=l.id and m.kind in ('reserve','unreserve')
        group by m.warehouse_id,m.cell_id,m.batch_id having sum(case when kind='reserve' then quantity else -quantity end)<>0))`,
      [marked.rows.map(r=>r.id)]);
    if(unsafe.rowCount) throw new Problem(409,'reserve_changed','Проверьте документы и действующий резерв строки.');
    const result = await reserveAvailable(client, marked.rows, userIdOf(c),undefined,zoneId);
    if(selection && !result.reserved)
      throw new Problem(409,'no_stock','Нет свободного остатка по выбранным позициям. Изменений нет.');
    if(expectedQty!=null && result.reservedQty!==expectedQty)
      throw new Problem(409,'reserve_changed','Свободное количество изменилось. Обновите остаток и подтвердите заново.');
    if(full && (result.backordered || result.reserved!==marked.rows.length))
      throw new Problem(409,'reserve_shortage','Недостаточно товара для полного резерва. Обновите остаток или выберите частичный резерв.');
    if (result.reserved === 0 && result.backordered === 0) {
      await client.query('rollback');
      return problemResponse(c, new Problem(409, 'nothing_reserved',
        `Резервировать нечего: ${result.skipped.join('; ') || 'нет номенклатуры или количества'}`));
    }

    for (const row of marked.rows) {
      const after=await client.query('select quantity,status,to_order from line where id=$1',[row.id]);
      if(after.rows[0].status==='reserve')
        await logReserve(c,client,row.id,0,Number(after.rows[0].quantity),
          Number(after.rows[0].quantity)<Number(row.quantity)?'Частичный резерв с дозаказом':'Поставлен резерв');
      if(after.rows[0].status!==row.status || result.backorderIds.includes(row.id))
        await record(c,{entity:'line',entityId:row.id,action:'update',field:'quantity',oldValue:row.quantity,
          newValue:after.rows[0].quantity,details:{status:after.rows[0].status,backorderIds:result.backorderIds}},client,{strict:true});
      await client.query(`delete from line_selection where line_id=$1 and actor_id=$2`, [row.id,userIdOf(c)]);
    }

    await client.query('commit');
    return c.json({ ...result, total: marked.rowCount! }, 200);
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
});

export { api as supplyAvailable };
