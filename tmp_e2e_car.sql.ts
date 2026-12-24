import { Pool } from 'pg';
const p = new Pool({ connectionString: process.env.DATABASE_URL });

(async () => {
  // 1) есть ли хотя бы одна строка line (после seed --all) и одна машина в car
  const line = await p.query(`select id, version, car_id from line where not deleted order by id limit 1`);
  const car = await p.query(`select id, code, name from car where deleted_at is null and not inactive order by id limit 1`);
  console.log('line sample:', JSON.stringify(line.rows[0]));
  console.log('car sample:', JSON.stringify(car.rows[0]));
  if (!line.rows[0] || !car.rows[0]) { console.log('нет строк/машин — E2E невозможен'); await p.end(); return; }

  const lineId = line.rows[0].id, ver = Number(line.rows[0].version), carId = car.rows[0].id;
  // 2) привязать машину (как UI: POST /ui/lines/:id/car с If-Match версии — здесь прямой SQL путь сервера)
  const before = await p.query(`select car_id from line where id=$1`, [lineId]);
  await p.query(`update line set car_id=$2, version=version+1 where id=$1`, [lineId, carId]);
  const after = await p.query(`select l.car_id, coalesce(l.car_id, sh.car_id) as "effectiveCarId" from line l left join shipment sh on sh.id=l.shipment_doc_id and sh.deleted_at is null where l.id=$1`, [lineId]);
  console.log('bind: before car_id=', before.rows[0]?.car_id, '→ after car_id=', after.rows[0]?.car_id, 'effective=', after.rows[0]?.effectiveCarId);

  // 3) очистить (null)
  await p.query(`update line set car_id=null, version=version+1 where id=$1`, [lineId]);
  const cleared = await p.query(`select coalesce(l.car_id, sh.car_id) as "effectiveCarId" from line l left join shipment sh on sh.id=l.shipment_doc_id and sh.deleted_at is null where l.id=$1`, [lineId]);
  console.log('clear: effective car_id=', cleared.rows[0]?.effectiveCarId, '(fallback на shipment, если есть)');

  // 4) записать в журнал (audit_log) — как делает сервер (строгий)
  const r = await p.query(`insert into audit_log(entity, entity_id, action, field, old_value, new_value, details, at)
    values('line', $1, 'update', 'car_id', $2, $3, '{"via":"e2e-check"}', now()) returning id`, [lineId, before.rows[0]?.car_id ?? null, carId]);
  console.log('audit_log row:', r.rows[0]?.id);

  // 5) карточка: /ui/lines/:id/card отдаёт cars (только admin/manager) — серверный эквивалент: список car для выбора
  const cars = await p.query(`select c.id, c.code, c.name,
    (select a.value_value from car_attribute a where a.car_id=c.id and a.attr_kind='plate' and a.deleted_at is null limit 1) as plate,
    (select a.value_value from car_attribute a where a.car_id=c.id and a.attr_kind='vin' and a.deleted_at is null limit 1) as vin
    from car c where c.deleted_at is null and not c.inactive order by c.code, c.name`);
  console.log('cars for select:', cars.rows.length, 'sample:', JSON.stringify(cars.rows[0]));

  await p.end();
})();