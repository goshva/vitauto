import { expect, test } from 'bun:test';
import { request } from '../helpers/request.ts';
import { resetTo, seedRefs } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';

test('Привязка автомобиля заполняет семь реквизитов строки из автопарка', async () => {
  await seedRefs();
  await resetTo('happy');
  const id = 'b0000000-0000-0000-0000-000000000001';
  const carId = crypto.randomUUID();
  const attrs = {brand:'LADA', model:'Vesta', aggregate:'ДВС', plate:'А123ВС777',
    chassis:'CHS-654321', vin:'XTC210530M0123456', engine:'ENG-123456'};
  const path = '/ui/lines/'+id;
  const card = async () => (await request(path+'/card',{},'manager')).json() as Promise<any>;
  await pool.query("insert into car(id,name) values ($1,'Автомобиль для подбора')",[carId]);
  try {
    const before = await card();
    const post = (role:string) => request(path+'/car', {method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({carId,version:before.version,confirmed:true})},role);
    expect((await post('storekeeper')).status).toBe(403);
    expect((await post('manager')).status).toBe(200);
    expect((await post('manager')).status).toBe(409);
    const res = await request(path+'/car-attrs',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({attrs,version:before.version+1,confirmed:true})});
    expect(res.status).toBe(200);
    const after = await card();
    expect(after.cars.find((car:{id:string})=>car.id===carId)).toMatchObject(attrs);
    const columns = ['brand_fact','model_fact','aggregate_fact','gosnomer_fact','grz_fact','vin_fact','engine_fact'];
    expect(columns.map(key=>after.cells.find((cell:{id:string})=>cell.id===key)?.value)).toEqual(Object.values(attrs));
  } finally {
    await pool.query('update line set car_id=null where id=$1 and car_id=$2',[id,carId]);
    await pool.query('delete from car_attribute where car_id=$1',[carId]);
    await pool.query('delete from car where id=$1',[carId]);
  }
});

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
