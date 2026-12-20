import {purchaseFacts,availableAnalogs,purchaseCount} from './purchase-facts.ts';
import {guard} from './auth.ts';
import { physicalSupplier } from './supplier-draft.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { pool } from './db.ts';
import { Problem, problemResponse } from './problem.ts';
import { createApi } from './api.ts';
import { uuid } from './domain/uuid.ts';

// Данные для решения о закупке (ФТ v2 п. 16).
//
// «Если позиция уже покупалась — подсказка „у кого и по какой цене“ по истории
// закупок и остаткам, плюс блок „Аналоги“ по связанной номенклатуре».
//
// Зачем это нужно снабженцу. Позицию можно купить у трёх поставщиков по разной цене,
// и «на глаз» выбрать дешевле не выйдет: цены менялись, а помнит их только база.
// Подсказка собирает в одном ответе три вещи, которые иначе пришлось бы сверять
// вручную: у кого брали, по какой цене и что ещё есть на складе.

export const purchase = createApi();

const HistoryRow = z.object({
  supplierId: z.string().nullable(),
  supplier: z.string().nullable(),
  price: z.string().nullable().describe('Цена закупки в той поставке'),
  quantity: z.string().nullable(),
  date: z.string().nullable(),
  orderNumber: z.string().nullable(),
  receiptId:uuid, receiptNumber:z.string().nullable(),
});

const AnalogRow = z.object({
  id: z.string(),
  name: z.string(),
  article: z.string().nullable(),
  extCode: z.string().nullable(),
  price: z.string().nullable(),
  onHand:z.string(), available:z.string(),
});

purchase.openapi(createRoute({
  method: 'get',
  path: '/nomenclature/{id}/purchase-history',
  tags: ['purchase'],
  summary: 'У кого и по какой цене покупали, остаток и аналоги (ФТ v2 п. 16)',
  request: { params: z.object({ id: uuid }) },
  responses: {
    200: { description: 'Данные для закупки', content: { 'application/json': { schema: z.object({
      id: uuid, name: z.string(), article: z.string().nullable(),
      extCode: z.string().nullable(), brand: z.string().nullable(),
      price: z.string().nullable(),
      onHand: z.string().describe('Остаток на складе'),
      onOrder: z.string().describe('Уже заказано, но не пришло'),
      history: z.array(HistoryRow),
      analogs: z.array(AnalogRow),
    }) } } },
    403: { description: 'Нет доступа к ценам закупки' },
    404: { description: 'Номенклатура не найдена' },
  },
}), async (c) => {
  const denial=guard(c,'purchase.create');
  if(denial) return problemResponse(c,denial);
  const { id } = c.req.valid('param');

  const head = await pool.query<{
    id: string; name: string; article: string | null; ext_code: string | null;
    brand: string | null; price: string | null;
  }>(
    `select n.id, n.name, n.article, n.ext_code, b.name as brand, n.price::text
       from nomenclature n
       left join brand b on b.id = n.brand_id and b.deleted_at is null
      where n.id = $1 and n.deleted_at is null`,
    [id],
  );
  if (head.rowCount === 0) {
    return problemResponse(c, new Problem(404, 'not_found', `Номенклатура ${id} не найдена`));
  }

  const [history,analogs]=await Promise.all([purchaseFacts(id,10),availableAnalogs(id,10)]);

  const stock = await pool.query<{ on_hand: string; on_order: string }>(
    `select coalesce((select sum(sb.on_hand) from stock_balance sb
                       where sb.nomenclature_id = $1), 0)::text as on_hand,
            coalesce((select sum(l.quantity) from line l
                       where l.nomenclature_id = $1 and not l.deleted
                         and l.status in ('ordered', 'paid', 'in_transit')), 0)::text as on_order`,
    [id],
  );

  const h = head.rows[0]!;
  return c.json({
    id: h.id, name: h.name, article: h.article, extCode: h.ext_code,
    brand: h.brand, price: h.price,
    onHand: stock.rows[0]!.on_hand,
    onOrder: stock.rows[0]!.on_order,
    history,analogs,
  }, 200);
});

// --- GET /suppliers — контрагенты-поставщики по алфавиту -----------------------------
//
// «Форма выбора поставщика — справочник „Контрагенты“ по алфавиту». Отдельный адрес,
// а не `?is_supplier=true` у общего справочника: снабженцу нужны ТОЛЬКО поставщики, и
// заказчики в списке выбора — это ошибка, которую он заметит уже в документе.

purchase.openapi(createRoute({
  method: 'get',
  path: '/suppliers',
  tags: ['purchase'],
  summary: 'Поставщики по алфавиту',
  responses: {
    200: { description: 'Поставщики', content: { 'application/json': { schema: z.object({
      items: z.array(z.object({
        id: z.string(), name: z.string(), inn: z.string().nullable(),
        /** Сколько раз у него покупали — по этому и выбирают. */
        purchases: z.number().int(),
      })),
      total: z.number().int(),
    }) } } },
  },
}), async (c) => {
  const r = await pool.query<{ id: string; name: string; inn: string | null; purchases: string }>(
    `select cp.id, cp.name, cp.inn,
            ${purchaseCount} as purchases
       from counterparty cp
      where ${physicalSupplier}
      order by cp.name`,
  );
  return c.json({
    items: r.rows.map((x) => ({ ...x, purchases: Number(x.purchases) })),
    total: r.rowCount ?? 0,
  }, 200);
});
