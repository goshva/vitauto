import { z } from 'zod';
import type { Context } from 'hono';
import { pool } from './db.ts';
import { Problem } from './problem.ts';
import { record } from './audit.ts';
import { roleOf } from './auth.ts';
import { uuid } from './domain/uuid.ts';

const input = z.object({
  carId: uuid.nullable().describe('id ТС из справочника автопарка; null — очистить связь'),
  version: z.number().int().positive(),
  confirmed: z.literal(true),
});

/** Привязка/очистка автомобиля строки (карточка строки). If-Match по версии, журнал, права admin+manager. */
export async function bindLineCar(c: Context) {
  if (!['manager', 'admin'].includes(roleOf(c))) throw new Problem(403, 'forbidden', 'Выбор автомобиля доступен менеджеру и администратору.');
  const id = uuid.safeParse(c.req.param('id'));
  const parsed = input.safeParse(await c.req.json().catch(() => null));
  if (!id.success || !parsed.success) throw new Problem(400, 'bad_request', 'Укажите автомобиль и подтвердите изменение.');
  const { carId, version } = parsed.data;
  const db = await pool.connect();
  try {
    await db.query('begin');
    const { rows: [line] } = await db.query(`select l.version, l.car_id, coalesce(l.customer_id,(select counterparty_id from customer_order where id=l.customer_order_id)) customer, sh.car_id as "shipmentCarId"
      from line l left join shipment sh on sh.id = l.shipment_doc_id and sh.deleted_at is null
      where l.id = $1 and not l.deleted for update of l`, [id.data]);
    if (!line) throw new Problem(404, 'not_found', 'Строка не найдена или удалена.');
    if (line.version !== version) throw new Problem(409, 'version_conflict', `Строку изменили: ожидалась версия ${version}, в базе ${line.version}. Откройте строку заново.`);
    if (carId) {
      const { rowCount } = await db.query(`select 1 from car where id = $1 and deleted_at is null and not inactive and (customer_id is null or customer_id=$2) for share`, [carId,line.customer]);
      if (!rowCount) throw new Problem(409, 'car_missing', 'Автомобиль недоступен или принадлежит другому заказчику.');
    }
    await db.query(`update line set car_id = $2, version = version + 1, updated_at = now() where id = $1`, [id.data, carId]);
    await record(c, { entity: 'line', entityId: id.data, action: 'update', field: 'car_id',
      oldValue: line.car_id ?? line.shipmentCarId ?? null, newValue: carId,
      details: { via: 'ui/lines/car' } }, db, { strict: true });
    await db.query('commit');
    const { rows: [fresh] } = await db.query(`select l.car_id, coalesce(l.car_id, sh.car_id) as "effectiveCarId"
      from line l left join shipment sh on sh.id = l.shipment_doc_id and sh.deleted_at is null where l.id = $1`, [id.data]);
    return c.json({ carId: fresh.car_id, effectiveCarId: fresh.effectiveCarId, version: version + 1 });
  } catch (error) {
    await db.query('rollback');
    if ((error as { code?: string }).code === '23503') throw new Problem(409, 'car_missing', 'Выбранного автомобиля нет в справочнике.');
    throw error;
  } finally { db.release(); }
}