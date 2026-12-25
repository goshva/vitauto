import { createRoute, z } from '@hono/zod-openapi';
import { guard, userIdOf } from './auth.ts';
import { activeHolds, requireOwner } from './reservation-ledger.ts';
import { lockNomenclatures,reservedOf } from './stock-moves.ts';
import {logReserve,resetReleasedLine} from './line-reservation.ts';
import { pool } from './db.ts';
import { Problem, problemResponse } from './problem.ts';
import { createApi } from './api.ts';
import { uuid } from './domain/uuid.ts';
import { stockQuantity } from './package-quantity';

// Склад: остатки и движения (2 операции).
//
// Остаток НЕ хранится в строке — он вычисляется из движений представлением
// `stock_balance`. Поэтому ручное движение доступно, а «правка остатка» — нет:
// правка остатка напрямую разошлась бы с движениями, и никто не смог бы объяснить,
// откуда взялось число.

export const stock = createApi();

const MOVE_KINDS = ['receipt', 'expense', 'write_off', 'reserve', 'unreserve', 'shipment', 'return'] as const;

// --- GET /stock/balance ---------------------------------------------------------------

const BalanceQuery = z.object({
  nomenclatureId: uuid.optional(),
  warehouseId: uuid.optional(),
  onlyPositive: z.enum(['true', 'false']).optional().describe('Только ненулевой остаток'),
  limit: z.coerce.number().int().min(1).max(500).optional().default(100),
});

stock.openapi(createRoute({
  method: 'get',
  path: '/stock/balance',
  tags: ['warehouse'],
  summary: 'Остатки по номенклатуре и местам хранения',
  request: { query: BalanceQuery },
  responses: {
    200: { description: 'Остатки', content: { 'application/json': { schema: z.object({
      items: z.array(z.object({
        nomenclature_id: z.string(),
        nomenclature: z.string().nullable(),
        article: z.string().nullable(),
        warehouse_id: z.string().nullable(),
        warehouse: z.string().nullable(),
        cell_id: z.string().nullable(),
        cell: z.string().nullable(),
        batch_id: z.string().nullable(),
        on_hand: z.string(),
        unit: z.string().nullable(), package_quantity:z.string().nullable(),
        reserved: z.string(),
        available: z.string().describe('Свободный остаток: on_hand − reserved'),
      })),
      total: z.number().int(),
    }) } } },
    400: { description: 'Некорректный фильтр' },
  },
}), async (c) => {
  const { nomenclatureId, warehouseId, onlyPositive, limit } = c.req.valid('query');
  const params: unknown[] = [];
  let where = 'where 1 = 1';

  if (nomenclatureId) { params.push(nomenclatureId); where += ` and sb.nomenclature_id = $${params.length}`; }
  if (warehouseId) { params.push(warehouseId); where += ` and sb.warehouse_id = $${params.length}`; }
  if (onlyPositive === 'true') where += ' and (sb.on_hand <> 0 or sb.reserved <> 0)';

  params.push(limit);
  const r = await pool.query(
    `select sb.nomenclature_id, n.name as nomenclature, n.article,
            sb.warehouse_id, w.name as warehouse,
            sb.cell_id, c.code as cell,
            sb.batch_id,
            sb.on_hand::text, sb.reserved::text,n.package_quantity::text,u.name unit,
            (sb.on_hand - sb.reserved)::text as available
       from stock_balance sb
       left join nomenclature n on n.id = sb.nomenclature_id
       left join unit u on u.id=coalesce(n.package_unit_id,n.unit_id)
       left join warehouse w on w.id = sb.warehouse_id
       left join storage_cell c on c.id = sb.cell_id
       ${where}
      order by n.name, c.code
      limit $${params.length}`,
    params,
  );
  return c.json({ items: r.rows as never[], total: r.rowCount ?? 0 }, 200);
});

// --- POST /stock/moves — ручное движение ---------------------------------------------

stock.openapi(createRoute({
  method: 'post',
  path: '/stock/moves',
  tags: ['warehouse'],
  summary: 'Провести движение по складу (инвентаризация, списание)',
  request: { body: { content: { 'application/json': { schema: z.object({
    nomenclatureId: uuid,
    warehouseId: uuid,
    cellId: uuid.optional(),
    batchId: uuid.optional(),
    lineId: uuid.optional(),
    kind: z.enum(MOVE_KINDS),
    packages:z.boolean().optional().describe('Количество указано в целых упаковках'),
    quantity: z.string().describe('Количество; для расхода укажите положительное число'),
    comment: z.string().optional(),
  }) } } } },
  responses: {
    201: { description: 'Движение создано', content: { 'application/json': { schema: z.object({
      moveId: uuid, onHand: z.string(),
    }) } } },
    400: { description: 'Некорректные данные движения' },
    403: { description: 'Недостаточно прав или резерв другого сотрудника' },
    409: { description: 'Резерв отсутствует, неоднозначен или количество превышает остаток' },
  },
}), async (c) => {
  const body = c.req.valid('json');
  const denial = guard(c, body.kind === 'unreserve' ? 'line.transition' : 'stock.issue');
  if (denial) return problemResponse(c, denial);


  const client = await pool.connect();
  try {
    await client.query('begin');
    if(body.lineId && body.kind==='unreserve')
      await client.query('select id from line where id=$1 for update',[body.lineId]);
    await lockNomenclatures(client,[body.nomenclatureId]);
    const converted=await stockQuantity(client,body.nomenclatureId,body.quantity,body.packages,body.kind==='unreserve');
    const qty=Number(converted.quantity);
    if(converted.divisible && body.kind!=='unreserve' && body.cellId && !(await client.query(`select 1 from storage_cell where id=$1 and warehouse_id=$2
      and not inactive and not blocked and deleted_at is null`,[body.cellId,body.warehouseId])).rowCount)
      throw new Problem(400,'bad_cell','Проверьте ячейку выбранного склада.');
    if (converted.divisible && ['expense','write_off','shipment','reserve'].includes(body.kind)) {
      const {rows:[row]}=await client.query(`select sb.on_hand-sb.reserved >= $5::numeric enough
        from stock_balance sb
        where sb.nomenclature_id=$1 and warehouse_id=$2 and cell_id is not distinct from $3
          and batch_id is not distinct from $4`,[body.nomenclatureId,body.warehouseId,body.cellId??null,body.batchId??null,converted.quantity]);
      if (!row?.enough)
        throw new Problem(409,'stock_shortage','Недостаточно свободного остатка в указанной ячейке и партии.');
    }

    if(body.lineId && body.kind!=='unreserve')
      throw new Problem(400,'bad_request','Для резерва по строке используйте действие заказа.');
    if (body.kind === 'unreserve') {
      if(!body.lineId && !body.batchId && !body.cellId)
        throw new Problem(409,'reserve_ambiguous','Укажите строку, партию или ячейку резерва.');
      const holds = (await activeHolds(client,body.nomenclatureId,body.lineId)).filter(h =>
        h.warehouseId===body.warehouseId && (!body.cellId || h.cellId===body.cellId)
        && (!body.batchId || h.batchId===body.batchId));
      if(!holds.length) throw new Problem(409,'reserve_not_found','Активный резерв не найден.');
      const h=holds[0]!;
      if(holds.length!==1 || h.lineId!==(body.lineId??null))
        throw new Problem(409,'reserve_ambiguous','Укажите конкретную строку резерва.');
      requireOwner(h,userIdOf(c));
      body.cellId=h.cellId??undefined;
      body.batchId=h.batchId??undefined;
      if(qty>Number(h.qty) || Math.round(qty*1000)/1000!==qty)
        throw new Problem(409,'reserve_exceeded','Проверьте количество и остаток резерва.');
    }

    const move = await client.query<{ id: string }>(
      `insert into stock_move (nomenclature_id, warehouse_id, cell_id, batch_id, kind, quantity, comment, author_id,line_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [body.nomenclatureId,body.warehouseId,body.cellId??null,body.batchId??null,body.kind,
       converted.quantity,[body.comment,converted.note].filter(Boolean).join(' · ')||null,userIdOf(c),body.lineId??null],
    );

    if(body.lineId && body.kind==='unreserve'){
      const after=await reservedOf(client,body.lineId);
      if(!after)await resetReleasedLine(client,body.lineId);
      else await client.query('update line set version=version+1,updated_at=now() where id=$1',[body.lineId]);
      await logReserve(c,client,body.lineId,Math.round((after+qty)*1000)/1000,after,'Снятие резерва на складе');
    }
    // Остаток читаем из представления сразу после движения: оператор должен видеть,
    // что получилось, а не искать это в другом экране.
    const balance = await client.query<{ on_hand: string }>(
      `select coalesce(on_hand, 0)::text as on_hand from stock_balance
        where nomenclature_id = $1
          and warehouse_id is not distinct from $2
          and cell_id is not distinct from $3
          and batch_id is not distinct from $4`,
      [body.nomenclatureId, body.warehouseId, body.cellId ?? null, body.batchId ?? null],    );

    await client.query('commit');
    return c.json({ moveId: move.rows[0]!.id, onHand: balance.rows[0]?.on_hand ?? '0' }, 201);
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
});
