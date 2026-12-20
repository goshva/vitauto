import {requestFromReceipt} from './receipt-return.ts';
import {nextReturn,supplierRequest} from './return-items.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { pool } from './db.ts';
import { Problem, problemResponse } from './problem.ts';
import { createApi } from './api.ts';
import { uuid } from './domain/uuid.ts';
import { RETURN_KINDS, RETURN_STATUSES } from './domain/return-state.ts';
import { validateReturnLines } from './return-validate.ts';
import { userIdOf, guard } from './auth.ts';
import { record } from './audit.ts';

// Возвраты: список, карточка и оформление (3 операции).
//
// Три процесса, которые в legacy были ОДНОЙ формой с разными кнопками, а в модели —
// тремя сценариями:
//   client   — «Возврат от клиента» (N3 → K6 → M19 → M16 → K6 → P3)
//   supplier — «Возврат поставщику (от менеджера)» (M16)
//   internal — «Отказ клиента при получении товара» (N2a)
//
// Движение возврата (принять, передать поставщику, закрыть, отменить) — в
// `returns-flow.ts`: файл обязан держать ≤ 200 строк.

export const returns = createApi();

// --- GET /returns --------------------------------------------------------------------

const ListQuery = z.object({
  kind: z.enum(RETURN_KINDS).optional().describe('client / supplier / internal'),
  status: z.enum(RETURN_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(50),
});

returns.openapi(createRoute({
  method: 'get',
  path: '/returns',
  tags: ['returns'],
  summary: 'Список возвратов',
  request: { query: ListQuery },
  responses: {
    200: { description: 'Возвраты', content: { 'application/json': { schema: z.object({
      items: z.array(z.record(z.string(), z.unknown())),
      total: z.number().int(),
    }) } } },
    400: { description: 'Неизвестный вид или состояние' },
  },
}), async (c) => {
  const { kind, status, limit } = c.req.valid('query');
  const params: unknown[] = [];
  let where = 'where deleted_at is null';

  if (kind) { params.push(kind); where += ` and kind = $${params.length}`; }
  if (status) { params.push(status); where += ` and status = $${params.length}`; }

  params.push(limit);
  const r = await pool.query(
    `select id, number, date, kind, status, counterparty_id, total, version
       from return_order ${where} order by date desc, number limit $${params.length}`,
    params,
  );
  return c.json({ items: r.rows as never[], total: r.rowCount ?? 0 }, 200);
});

// --- GET /returns/{id} — возврат вместе со строками ----------------------------------

returns.openapi(createRoute({
  method: 'get',
  path: '/returns/{id}',
  tags: ['returns'],
  summary: 'Возврат со строками',
  request: { params: z.object({ id: uuid }) },
  responses: {
    200: { description: 'Возврат и его строки', content: { 'application/json': { schema: z.object({
      header: z.record(z.string(), z.unknown()),
      lines: z.array(z.record(z.string(), z.unknown())),
    }) } } },
    404: { description: 'Возврат не найден' },
  },
}), async (c) => {
  const { id } = c.req.valid('param');

  const head = await pool.query(
    `select id, number, date, kind, status, counterparty_id, total, version
       from return_order where id = $1 and deleted_at is null`,
    [id],
  );
  if (head.rowCount === 0) {
    return problemResponse(c, new Problem(404, 'not_found', `Возврат ${id} не найден`));
  }

  const lines = await pool.query(
    `select l.id, l.status, coalesce(ri.quantity,l.quantity) quantity,ri.supplier_id,ri.supplier_order_id,ri.issued_at,l.nomenclature_id, l.shipment_doc_id, f.fact_name, f.fact_article
       from line l left join line_fact f on f.id = l.id left join return_item ri on ri.line_id=l.id and ri.return_id=$1
      where (ri.line_id is not null or l.return_id = $1) and not l.deleted
      order by l.id`,
    [id],
  );
  return c.json({ header: head.rows[0] as never, lines: lines.rows as never[] }, 200);
});

// --- POST /returns — оформление по отмеченным строкам (N3) ---------------------------

returns.openapi(createRoute({
  method: 'post',
  path: '/returns',
  tags: ['returns'],
  summary: 'Оформить возврат по отмеченным строкам (N3)',
  request: { body: { content: { 'application/json': { schema: z.object({
    receiptId:uuid.optional(),lineVersion:z.number().int().positive().optional(),
    warehouseConfirmed:z.boolean().optional().describe('Оператор подтвердил физическое поступление от клиента'),
    kind: z.enum(RETURN_KINDS)
      .describe('client — от клиента, supplier — поставщику, internal — отказ при получении'),
    lineIds:z.array(uuid).min(1).max(200).optional(),sourceReturnId:uuid.optional(),supplierOrderId:uuid.optional(),
    quantity:z.string().regex(/^\d{1,12}(?:\.\d{1,3})?$/).refine(x=>Number(x)>0).optional(),
    comment: z.string().optional(),
  }) } } } },
  responses: {
    201: { description: 'Возврат оформлен', content: { 'application/json': { schema: z.object({
      id: uuid, number: z.string(), lines: z.number().int(),
    }) } } },
    409: { description: 'Нет отмеченных строк для возврата' },
  },
}), async (c) => {
  // Право на возврат (БТ п. 18): менеджер И кладовщик. До этой правки стражи не было
  // ВООБЩЕ — возврат мог оформить кто угодно, включая механика, который к складу
  // отношения не имеет.
  const noRight = guard(c, 'return.create');
  if (noRight) return problemResponse(c, noRight);

  const { kind,lineIds,quantity,sourceReturnId,supplierOrderId,warehouseConfirmed,receiptId,lineVersion } = c.req.valid('json');
  if(kind==='client' && !warehouseConfirmed)
    return problemResponse(c,new Problem(409,'warehouse_confirmation_required','Подтвердите фактическое поступление детали на склад.'));

  // ВЫБОРКА, ПРОВЕРКИ И БЛОКИРОВКА — ВНУТРИ ТРАНЗАКЦИИ (задачи 1 и 2).
  //
  // Дефект: строки выбирались до транзакции, и два параллельных запроса получали один
  // набор — создавались два документа возврата на одни строки. Теперь выбор идёт под
  // `for update of l`: второй запрос ждёт, видит, что строки уже заняты (`return_id`),
  // и получает отказ, а не создаёт дубль.
  const client = await pool.connect();
  try {
    await client.query('begin');

    if(receiptId){
      if(kind!=='supplier' || sourceReturnId || !supplierOrderId || !quantity || lineIds?.length!==1 || !lineVersion)
        throw new Problem(400,'receipt_required','Укажите одну строку приёмки, закупку и количество.');
      const supplier=await requestFromReceipt(c,client,lineIds[0]!,receiptId,supplierOrderId,quantity,lineVersion);
      await client.query('commit');
      return c.json(supplier,201);
    }
    if(kind==='supplier'){
      if(!sourceReturnId || quantity || lineIds)throw new Problem(400,'source_required','Выберите принятый возврат клиента.');
      const supplier=await supplierRequest(client,sourceReturnId,userIdOf(c),false,supplierOrderId);
      await client.query('commit');
      return c.json(supplier,201);
    }
    const marked=await client.query(`select l.id,l.customer_id counterparty_id,l.shipment_doc_id,l.status,
        l.quantity,l.warehouse_id,l.return_id,old.status old_status
      from line l left join return_order old on old.id=l.return_id
      where not l.deleted and l.operation='sale' and (case when $1::uuid[] is null then exists
        (select 1 from line_mark m where m.id=l.id and m.marked and m.marked_by_id=$2)
        else l.id=any($1) end)
      order by l.id for update of l`,[lineIds??null,userIdOf(c)]);
    if((lineIds && marked.rowCount!==lineIds.length) || (quantity && marked.rowCount!==1))
      throw new Problem(409,'invalid_set','Проверьте состав возврата. Количество задаётся для одной строки.');
    for(const l of marked.rows) if(l.return_id && l.old_status==='closed')
    {
      await client.query('update line set return_id=null where id=$1',[l.id]);
      const {rows:[rest]}=await client.query(`select least(quantity,"shippedQty"-"returnedQty") qty from line_view where id=$1`,[l.id]);
      l.quantity=rest.qty;
    }
    if(new Set(marked.rows.map(l=>l.counterparty_id)).size>1)throw new Problem(409,'mixed_customer','Выберите одного клиента.');
    // Набор либо проходит целиком, либо отклоняется целиком: частичного возврата из
    // смешанного набора не бывает (задача 1).
    if(!quantity && marked.rows.some(l=>l.old_status==='closed' && Number(l.quantity)<=0))
      throw new Problem(409,'nothing_left','Всё отгруженное количество уже возвращено.');
    const denial = await validateReturnLines(client, marked.rows,quantity);
    if (denial) {
      await client.query('rollback');
      return problemResponse(c, denial);
    }
    const sourceShipment = String(marked.rows[0]!.shipment_doc_id);
    const number=await nextReturn(client);
    const head = await client.query<{ id: string }>(
      `insert into return_order (number, kind, status, operation, counterparty_id, warehouse_id,
                                 author_id)
       values ($1, $2, 'new', 'sale', $3, coalesce($5::uuid,'44444444-4444-4444-4444-444444444401'), $4)
       returning id`,
      [number, kind, marked.rows[0]!.counterparty_id, userIdOf(c),marked.rows[0].warehouse_id],
    );
    const returnId = head.rows[0]!.id;

    for (const line of marked.rows) {
      await client.query('insert into return_item(return_id,line_id,quantity,prior_status) values($1,$2,$3,$4)',
        [returnId,line.id,quantity??line.quantity,line.status]);
      await client.query(
        `update line set return_id = $2, status = 'return', version = version + 1, updated_at = now()
          where id = $1`,
        [line.id, returnId],
      );
      await client.query(`update line_mark set marked = false where id = $1 and marked_by_id=$2`, [line.id,userIdOf(c)]);
    }

    // ССЫЛКА НА ИСХОДНУЮ ОТГРУЗКУ (ФТ v18, инвариант 4). Отгрузка одна и уже
    // подтверждена проверкой выше — ссылка ставится прямо, без «первой из найденных».
    await client.query(
      `update return_order set shipment_id = $2 where id = $1`,
      [returnId, sourceShipment],
    );

    await record(c, {
      entity: 'return_order', entityId: returnId, action: 'create',
      newValue: number,details:{kind,warehouseConfirmed:kind==='client' && warehouseConfirmed===true},
    },client,{strict:true});
    await client.query('commit');
    return c.json({ id: returnId, number, lines: marked.rowCount! }, 201);
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
});
