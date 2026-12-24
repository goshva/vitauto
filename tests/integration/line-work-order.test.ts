import { test,expect,beforeEach } from 'bun:test';
import { seedRefs,resetTo } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';
import { request } from '../helpers/request.ts';

const id='b0000000-0000-0000-0000-00000000000c';
const base='/ui/lines/'+id;
const card=async()=>await (await request(base+'/card',{},'admin')).json() as any;
const post=(body:object,path=base+'/work-order',role='admin')=>request(path,{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({confirmed:true,...body}),
},role);

beforeEach(async()=>{
  await seedRefs();
  await resetTo('repair_stock');
  await pool.query("update line set work_order_id=null,car_id=null,process_step=7,status='ready_to_ship',version=version+1 where id=$1",[id]);
});

test('M11 links an existing work order and allows G3',async()=>{
  const {version,workOrderLink:work}=await card();
  expect(work.orders.length).toBeGreaterThan(0);
  const target={kind:'existing',id:work.orders[0].id};
  const data={version,carId:work.carId,target};
  expect((await post({...data,version:version+1})).status).toBe(409);
  expect((await post(data,undefined,'mechanic')).status).toBe(403);
  expect((await post({...data,target:{...target,id}})).status).toBe(409);
  expect((await post(data)).status).toBe(200);
  const linked=await card();
  expect(linked.workOrderLink.linked).toBe(target.id);
  expect(linked.route.blocks).toHaveLength(0);
  const res=await post({dir:'next',line:{id,version:linked.version,process:'repair_stock',step:7}},'/lines/step');
  expect(res.status).toBe(200);
  expect((await card()).step).toBe(8);
});

test('M11 creates a work order once and reuses the sale line',async()=>{
  const {version,workOrderLink:work}=await card();
  const data={version,carId:work.carId,target:{kind:'create'}};
  const res=await post(data);
  expect(res.status).toBe(200);
  const order=await res.json() as any;
  expect((await post(data)).status).toBe(409);
  expect((await request('/work-orders/'+order.id,{method:'DELETE'},'admin')).status).toBe(409);
  expect((await pool.query('select id from line where work_order_id=$1 and not deleted',[order.id])).rows).toEqual([{id}]);
});
