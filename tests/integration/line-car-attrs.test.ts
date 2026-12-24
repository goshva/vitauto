import { expect, test } from 'bun:test';
import { request } from '../helpers/request.ts';
import { resetTo, seedRefs } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';

test('Частичное обновление автомобиля сохраняет остальные реквизиты', async () => {
  await seedRefs();
  await resetTo('happy');
  const id = 'b0000000-0000-0000-0000-000000000001';
  const carId = crypto.randomUUID();
  await pool.query("insert into car(id,name) values ($1,'Test')", [carId]);
  try {
    const { rows: [line] } = await pool.query(
      'update line set car_id=$2 where id=$1 returning version,car_id', [id, carId]);
    expect(line.car_id).toBeTruthy();
    const post = (attrs: object, version = line.version) => request('/ui/lines/' + id + '/car-attrs', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ attrs, version, confirmed: true }),
    });
    expect((await post({ unknown: 'x' })).status).toBe(400);
    expect((await post({})).status).toBe(400);
    expect((await post({ model: 'X' }, line.version + 1)).status).toBe(409);
    const first = await post({ brand: 'Test', model: 'A' });
    expect(first.status).toBe(200);
    const result = await post({ model: ' B ' }, (await first.json() as {version:number}).version);
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ attrs: { brand: 'Test', model: 'B' } });
  } finally {
    await pool.query('update line set car_id=null where id=$1 and car_id=$2', [id, carId]);
    await pool.query('delete from car_attribute where car_id=$1', [carId]);
    await pool.query('delete from car where id=$1', [carId]);
  }
});
