import { beforeEach,expect,test } from 'bun:test';
import { request } from '../helpers/request.ts';
import { resetTo,seedRefs } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';

const id='b0000000-0000-0000-0000-000000000001';
const card=async(role='manager')=>await (await request('/ui/lines/'+id+'/card',{},role)).json() as any;
const post=(path:string,data:object,role='manager')=>request(path,{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(data)},role);
const move=(c:any,role='manager')=>post('/lines/step',{dir:'next',confirmed:true,
  line:{id,version:c.version,step:c.step,process:c.process}},role);
beforeEach(async()=>{
  await seedRefs();
  await resetTo('happy');
  await pool.query('update line set process_step=3 where id=$1',[id]);
});

for (const role of ['manager','admin']) test('Закупка из карточки без отметок — '+role,async()=>{
  const a=await card(role);
  expect(a.route.next.nodes).toEqual(['M4']);
  expect((await move(a,role)).status).toBe(200);
  const b=await card(role);
  expect(b.step).toBe(4);
  expect(b.purchase.selected).toBe('66666666-6666-6666-6666-666666666604');
  expect(b.purchase.suppliers.some((s:any)=>s.id===b.purchase.selected)).toBe(true);
  expect((await card('storekeeper')).purchase).toBeNull();
  expect((await move(b,role)).status).toBe(409);
  const data={lineId:id,supplierId:b.purchase.selected,cardVersion:b.version,confirmed:true};
  const buy=(extra:object={},actor=role)=>post('/supplier-orders',{...data,...extra},actor);
  expect((await buy({},'storekeeper')).status).toBe(403);
  expect((await buy({confirmed:false})).status).toBe(400);
  expect((await buy({cardVersion:a.version})).status).toBe(409);
  expect((await buy({supplierId:id})).status).toBe(409);
  const responses=await Promise.all([buy(),buy()]);
  expect(responses.map(r=>r.status).sort()).toEqual([201,409]);
  const c=await card(role);
  expect(c.step).toBe(4);
  expect(c.purchase.number).toMatch(/^ЗП-/);
  expect(c.purchase.suppliers).toBeUndefined();
  expect((await move(c,role)).status).toBe(200);
  expect((await card(role)).step).toBe(5);
  expect((await move(await card(),'manager')).status).toBe(403);
});
