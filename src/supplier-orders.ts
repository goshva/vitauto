import {checkLineOrderAuthor} from './domain/document-rights.ts';
import {actorOf} from './auth.ts';
import { createSupplierDraft } from './supplier-draft.ts';
import { purchasePoint } from './card-purchase.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { pool } from './db.ts';
import { Problem, problemResponse } from './problem.ts';
import { createApi } from './api.ts';
import { uuid } from './domain/uuid.ts';
import { SUPPLIER_ORDER_STATUSES } from './domain/supplier-order-state.ts';
import { hideColumns } from './domain/columns.ts';
import { roleOf, userIdOf } from './auth.ts';
import { record } from './audit.ts';

// Заказ поставщику: список, карточка, создание (3 операции).
//
// Закупка идёт от строк в статусе «Новый» или «В работе»: задание (M4) переводит
// их в «Заказан», но документ заказа поставщику создаётся отдельно — чтобы
// поставщик и срок поставки были видны оператору.
//
// Подтверждение, отмена и получение — в `supplier-orders-flow.ts`.

export const supplierOrders = createApi();

/** Статусы строк, из которых создаётся заказ поставщику. */
const ORDERABLE = ['new', 'in_work', 'ordered'];

// --- GET /supplier-orders -------------------------------------------------------------

const ListQuery = z.object({
  status: z.enum(SUPPLIER_ORDER_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(50),
});

supplierOrders.openapi(createRoute({
  method: 'get',
  path: '/supplier-orders',
  tags: ['purchase'],
  summary: 'Список заказов поставщику',
  request: { query: ListQuery },
  responses: {
    200: { description: 'Заказы', content: { 'application/json': { schema: z.object({
      items: z.array(z.record(z.string(), z.unknown())), total: z.number().int(),
    }) } } },
    400: { description: 'Неизвестное состояние' },
  },
}), async (c) => {
  const { status, limit } = c.req.valid('query');
  const params: unknown[] = [];
  let where = 'where s.deleted_at is null';

  if (status) { params.push(status); where += ` and s.status = $${params.length}`; }
  params.push(limit);

  const r = await pool.query(
    `select s.id, s.number, s.date, s.status, s.organization_id, s.counterparty_id, s.customer_order_id,
            s.receipt_date, s.total, s.version, cp.name as supplier,
            (select count(*) from line l where l.supplier_order_id = s.id and not l.deleted) as lines
       from supplier_order s
       left join counterparty cp on cp.id = s.counterparty_id
       ${where} order by s.date desc, s.number limit $${params.length}`,
    params,
  );
  return c.json({
    // Сумма заказа — это цена закупки, и кладовщику она закрыта (ФТ v2 п. 5).
    // Сам заказ при этом виден: кладовщик принимает товар по нему (K1).
    items: hideColumns(roleOf(c), r.rows) as never[],
    total: r.rowCount ?? 0,
  }, 200);
});

// --- GET /supplier-orders/{id} — вынесен в `supplier-orders-card.ts` ---------------
// (файл вышел за лимит 200 строк; там же чтение удалённого заказа по includeDeleted=1)

// --- POST /supplier-orders — создание заказа ------------------------------------------

supplierOrders.openapi(createRoute({
  method: 'post',
  path: '/supplier-orders',
  tags: ['purchase'],
  summary: 'Создать заказ поставщику по отмеченным строкам',
  request: { body: { content: { 'application/json': { schema: z.object({
    organizationId: uuid.optional(),
    supplierId: uuid.optional().describe('Если не указан — берётся из строки'),
    receiptDate: z.string().optional().describe('Ожидаемая дата поступления'),
    lineId: uuid.optional(),
    cardVersion: z.number().int().positive().optional(),
    confirmed: z.boolean().optional(),
    offerId: uuid.optional(),
    offerTerms: z.object({price:z.string().regex(/^\d{1,13}(?:\.\d{1,2})?$/),days:z.number().int().nonnegative().nullable()}).optional(),
  }) } } } },
  responses: {
    201: { description: 'Заказ создан', content: { 'application/json': { schema: z.object({
      id: uuid, number: z.string(), lines: z.number().int(), skipped: z.array(z.string()),
    }) } } },
    409: { description: 'Нет отмеченных строк, годных к закупке' },
  },
}), async (c) => {
  const { supplierId, receiptDate, lineId, offerId, offerTerms, cardVersion, confirmed } = c.req.valid('json');
  if (cardVersion !== undefined && (!confirmed || !lineId || !supplierId || offerId || receiptDate))
    return problemResponse(c,new Problem(400,'card_purchase','Выберите поставщика и подтвердите закупку.'));

  const marked = await pool.query<{ id: string; status: string; supplier_id: string | null; name: string }>(
    `select l.id, l.status, l.supplier_id, coalesce(f.fact_name, l.id::text) as name
       from line l
       left join line_fact f on f.id = l.id
      where not l.deleted and l.supplier_order_id is null and
        (case when $1::uuid is null then exists(select 1 from line_mark m where m.id=l.id and m.marked) else l.id=$1 end)
      order by l.order_date, l.id`, [lineId ?? null],
  );

  const ready = marked.rows.filter((l) => ORDERABLE.includes(l.status));
  if (ready.length === 0) {
    const why = lineId && !marked.rowCount ? 'Строка недоступна или закупка уже создана.' : marked.rowCount === 0
      ? 'Нет отмеченных строк.'
      : `Отмеченные строки не годны к закупке (статусы: ${[...new Set(marked.rows.map((l) => l.status))].join(', ')}).`;
    return problemResponse(c, new Problem(409, 'nothing_marked',
      `${why} К закупке годны: ${ORDERABLE.join(', ')}.`));
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("select pg_advisory_xact_lock(hashtext('supplier-order-number'))");
    const locked = await client.query(`select id,version,status,operation,process_id,process_step,nomenclature_id,quantity from line where id=any($1::uuid[]) and not deleted
      and supplier_order_id is null and status=any($2) order by id for update`,[ready.map(r=>r.id),ORDERABLE]);
    if (locked.rowCount !== ready.length) {
      await client.query('rollback');
      return problemResponse(c, new Problem(409,'version_conflict','Строки изменились. Обновите очередь.'));
    }
    const refused=await client.query(`select l.id from line l join customer_order co on co.id=l.customer_order_id
      where l.id=any($1::uuid[]) and (co.deleted_at is not null or co.status in ('refused','cancelled','closed'))`,[ready.map(r=>r.id)]);
    if(refused.rowCount) throw new Problem(409,'order_closed','Заказ клиента уже закрыт или отменён.');
    for(const r of locked.rows) {
      const deny=await checkLineOrderAuthor(client,actorOf(c),r.id);
      if(deny) throw deny;
    }
    if (cardVersion !== undefined) {
      const row = locked.rows[0];
      if (row.version !== cardVersion || row.status !== 'ordered' || !(Number(row.quantity)>0)
          || purchasePoint(row.operation,row.process_id,row.process_step) !== 'M4')
        throw new Problem(409,'version_conflict','Строка изменилась. Откройте карточку заново.');
      const valid = await client.query(`select 1 from counterparty cp,nomenclature n
        where cp.id=$1 and cp.is_supplier and not cp.inactive and cp.deleted_at is null
          and n.id=$2 and not n.inactive and n.deleted_at is null for share of cp,n`,[supplierId,row.nomenclature_id]);
      if (!valid.rowCount) throw new Problem(409,'invalid_purchase','Проверьте поставщика и номенклатуру.');
    }
    if (offerTerms && !offerId) throw new Problem(400,'offer_required','Не указан вариант поставки.');
    if (offerId) {
      if(offerTerms) {
        const locked=await client.query(`select id from supplier_offer where id=$1 and deleted_at is null
          and price=$2::numeric and delivery_days is not distinct from $3::integer for share`,
          [offerId,offerTerms.price,offerTerms.days]);
        if(!locked.rowCount) throw new Problem(409,'offer_changed','Цена или срок изменились. Обновите варианты поставки.');
      }
      const chosen = await client.query(`update line l set supplier_offer_id=o.id,
        supplier_id=o.supplier_id,cost_price=o.price from supplier_offer o
        where l.id=$1 and o.id=$2 and o.deleted_at is null and o.supplier_id=$3 and o.nomenclature_id=l.nomenclature_id`,
        [lineId, offerId, supplierId]);
      if (!chosen.rowCount) {
        await client.query('rollback');
        return problemResponse(c,new Problem(409,'offer_changed','Предложение изменилось. Обновите варианты поставки.'));
      }
    }

    const {number,orderId,organizationId}=await createSupplierDraft(client,ready[0]!.id,supplierId??ready[0]!.supplier_id,userIdOf(c),receiptDate,c.req.valid('json').organizationId);

    for (const line of ready) {
      // Статус не меняем: задание (M4) уже перевело строки в «Заказан».
      // Заказ поставщику фиксирует КОМУ и КОГДА — это отдельный факт.
      await client.query(
        `update line set supplier_order_id = $2, status=case when to_order then 'ordered' else status end, to_order=false,
           supplier_offer_id=case when $3::uuid is not null and supplier_id is distinct from $3 then null else supplier_offer_id end,
           supplier_id=case when $3::uuid is null then supplier_id else $3 end,
           version = version + 1, updated_at = now()
          where id = $1`,
        [line.id, orderId, lineId ? supplierId ?? null : null],
      );
      if (!lineId) await client.query(`update line_mark set marked = false where id = $1`, [line.id]);
    }

    const skipped = marked.rows.filter((l) => !ORDERABLE.includes(l.status))
      .map((l) => `${l.name}: из статуса «${l.status}» заказ поставщику не создаётся`);
    // Журнал: без этой записи история документа начиналась бы с удаления.
    await record(c, {
      entity: 'supplier_order', entityId: orderId, action: 'create',
      newValue: number, details:{lineId,supplierId,organizationId,cardVersion,confirmed},
    }, client, {strict:true});
    await client.query('commit');
    return c.json({ id: orderId, number, lines: ready.length, skipped }, 201);
  } catch (e) {
    await client.query('rollback');
    if (e instanceof Problem) return problemResponse(c,e);
    throw e;
  } finally {
    client.release();
  }
});
