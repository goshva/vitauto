import { z } from 'zod';
import type { Context } from 'hono';
import { pool } from './db.ts';
import { Problem, problemResponse } from './problem.ts';
import { record } from './audit.ts';
import { roleOf, userIdOf } from './auth.ts';
import { uuid } from './domain/uuid.ts';

const ATTR_KINDS = ['brand', 'model', 'aggregate', 'plate', 'chassis', 'vin', 'engine'] as const;
const ATTR_LABELS: Record<string, string> = {
  brand: 'Марка', model: 'Модель', aggregate: 'Агрегат', plate: 'Госномер',
  chassis: '№ Шасси', vin: 'VIN (ХТС)', engine: 'Двигатель',
};

const Body = z.object({
  version: z.number().int().positive(),
  confirmed: z.literal(true),
  attrs: z.record(z.string().trim().min(1).max(255)).refine(
    (o) => Object.keys(o).every((k) => ATTR_KINDS.includes(k as any)),
    { message: 'Неизвестный атрибут автомобиля.' },
  ),
});

/** Запись авто-атрибутов строки (карточка): upsert в car_attribute по line.car_id (fallback shipment.car_id). */
export async function bindLineCarAttrs(c: Context) {
  if (!['manager', 'admin'].includes(roleOf(c))) throw new Problem(403, 'forbidden', 'Правка реквизитов автомобиля доступна менеджеру и администратору.');
  const id = uuid.safeParse(c.req.param('id'));
  const parsed = Body.safeParse(await c.req.json().catch(() => null));
  if (!id.success || !parsed.success) throw new Problem(400, 'bad_request', 'Укажите версию строки и атрибуты автомобиля.');
  const { version, attrs } = parsed.data;
  const db = await pool.connect();
  try {
    await db.query('begin');
    const { rows: [line] } = await db.query(`select l.version, l.car_id, sh.car_id as "shipmentCarId"
      from line l left join shipment sh on sh.id = l.shipment_doc_id and sh.deleted_at is null
      where l.id = $1 and not l.deleted for update of l`, [id.data]);
    if (!line) throw new Problem(404, 'not_found', 'Строка не найдена или удалена.');
    if (line.version !== version) throw new Problem(409, 'version_conflict', `Строку изменили: ожидалась версия ${version}, в базе ${line.version}. Откройте строку заново.`);

    const effectiveCarId = line.car_id ?? line.shipmentCarId ?? null;
    const oldAttrs: Record<string, string | null> = {};
    if (effectiveCarId) {
      const { rows } = await db.query(`select attr_kind, value_value from car_attribute
        where car_id = $1 and attr_kind = any($2::text[]) and deleted_at is null`, [effectiveCarId, ATTR_KINDS]);
      for (const r of rows) oldAttrs[r.attr_kind] = r.value_value;
    }

    // Если у строки нет своего car_id — берём автомобиль отгрузки (он же читается карточкой).
    // Если и его нет — авто-реквизиты строки некуда писать: это ошибка «привяжите автомобиль».
    if (!effectiveCarId) {
      await db.query('rollback');
      throw new Problem(409, 'car_missing', 'У строки нет автомобиля. Сначала выберите ТС (кнопка «Автомобиль»), затем заполняйте реквизиты.');
    }

    const newAttrs: Record<string, string | null> = {};
    for (const kind of ATTR_KINDS) {
      const value = attrs[kind]?.trim() ?? '';
      const cleaned = value === '' ? null : value;
      newAttrs[kind] = cleaned;
      if (cleaned == null) {
        await db.query(`update car_attribute set value_value = null, version = version + 1, updated_at = now()
          where car_id = $1 and attr_kind = $2 and deleted_at is null`, [effectiveCarId, kind]);
      } else {
        const updated = await db.query(`update car_attribute set value_value = $2, version = version + 1, updated_at = now()
          where car_id = $1 and attr_kind = $2 and deleted_at is null`, [effectiveCarId, cleaned, kind]);
        if (!updated.rowCount) {
          await db.query(`insert into car_attribute (car_id, attr_kind, value_type, value_value)
            values ($1, $2, 'string', $3)`, [effectiveCarId, kind, cleaned]);
        }
      }
    }

    await record(c, { entity: 'line', entityId: id.data, action: 'update', field: 'car_attrs',
      oldValue: JSON.stringify(oldAttrs), newValue: JSON.stringify(newAttrs),
      details: { via: 'ui/lines/car-attrs', carId: effectiveCarId } }, db, { strict: true });
    await db.query('commit');

    const { rows: [fresh] } = await db.query(`select ${ATTR_KINDS.map((k) =>
      `(select a.value_value from car_attribute a where a.car_id = $1 and a.attr_kind = '${k}' and a.deleted_at is null limit 1) as "${k}"`).join(', ')}
      , l.version from line l where l.id = $2`, [effectiveCarId, id.data]);
    return c.json({
      carId: effectiveCarId,
      version: Number(fresh.version),
      attrs: Object.fromEntries(ATTR_KINDS.map((k) => [k, fresh[k] ?? null])),
    }, 200);
  } catch (error) {
    await db.query('rollback');
    if ((error as { code?: string }).code === '23503') throw new Problem(409, 'car_missing', 'Выбранного автомобиля нет в справочнике.');
    throw error;
  } finally { db.release(); }
}
