import { beforeEach,expect,test } from 'bun:test';
import { request } from '../helpers/request.ts';
import { resetTo,seedRefs } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';

const id='b0000000-0000-0000-0000-000000000001';
const post=(path:string,body:object,role='admin')=>request(path,{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
},role);
const card=async(role='admin')=>await (await request('/ui/lines/'+id+'/card',{},role)).json() as any;
const step=(c:any,extra:object={},role='admin')=>post('/lines/step',{dir:'next',confirmed:true,
  line:{id,version:c.version,process:c.process,step:c.step},...extra},role);
beforeEach(async()=>{ await seedRefs(); await resetTo('happy'); });

test('Возврат — выбор маршрута, подтверждение, защита от повтора и контроль приёмки',async()=>{
  await pool.query("update line set status='return',process_id=null,process_step=null where id=$1",[id]);
  const c=await card();
  expect(c.route.choices.map((x:any)=>x.id)).toEqual(['return','return_mgr']);
  expect((await card('manager')).route).toBeNull();
  const path='/lines/'+id+'/process';
  const data={processId:'return',version:c.version};
  expect((await post(path,data)).status).toBe(409);
  expect((await post(path,{...data,confirmed:true})).status).toBe(200);
  const a=await card();
  expect(a.route.next.nodes).toEqual(['K6']);
  expect(a.route.level).toBe('warning');
  expect((await step(a,{},'manager')).status).toBe(403);
  expect((await step(a,{confirmed:false})).status).toBe(409);
  expect((await step(a)).status).toBe(200);
  expect((await step(a)).status).toBe(409);
  const b=await card();
  expect(b.step).toBe(2);
  expect(b.route.level).toBe('blocked');
  expect((await step(b)).status).toBe(409);
  expect((await card()).step).toBe(2);
});

test('M4 не создаёт закупку, файл не заменяет заказ или оплату',async()=>{
  await pool.query("update line set process_id='happy',process_step=3,supplier_order_id=null where id=$1",[id]);
  const a=await card();
  expect((await step(a)).status).toBe(200);
  const b=await card();
  expect(b.route.blocks.join(' ')).toContain('Новая закупка');
  expect((await step(b,{attachment:{filename:'test.txt',content:'YWJj'}})).status).toBe(409);
  await pool.query("update line set process_step=5 where id=$1",[id]);
  const c=await card();
  expect(c.route.blocks.join(' ')).toContain('Новая закупка');
  expect((await step(c)).status).toBe(409);
});

test('Безопасный шаг не сбрасывает выбор, устаревшая карточка не меняет статус',async()=>{
  await pool.query("update line_mark set marked=true where id=$1",[id]);
  const a=await card();
  expect(a.route.level).toBe('safe');
  expect((await step(a)).status).toBe(200);
  expect((await pool.query('select marked from line_mark where id=$1',[id])).rows[0].marked).toBe(true);
  await pool.query("update line set status='closed' where id=$1",[id]);
  const b=await card();
  expect(b.route.level).toBe('blocked');
  expect((await step(b)).status).toBe(409);
});

test('M2 ремонта не резервирует услугу даже при положительном остатке',async()=>{
  const part='77777777-7777-7777-7777-777777777701';
  await pool.query("update line set process_id='car_repair_in',process_step=3,nomenclature_id=$2,quantity=1.5 where id=$1",[id,part]);
  await pool.query("update nomenclature set kind='service' where id=$1",[part]);
  try {
    await pool.query("insert into stock_move(nomenclature_id,kind,quantity) values ($1,'receipt',3)",[part]);
    const c=await card();
    expect(c.catalog).toBeNull();
    expect(c.route.reserve).toBe(false);
    expect(c.route.blocks.join(' ')).toContain('услуга');
    expect((await card('manager')).route.reserve).toBe(false);
    const response=await step(c,{reserve:true});
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('услуга');
    expect((await card()).step).toBe(3);
    expect((await pool.query("select 1 from stock_move where line_id=$1 and kind='reserve'",[id])).rowCount).toBe(0);
  } finally {
    await pool.query("update nomenclature set kind='good' where id=$1",[part]);
  }
});

test('M3 требует явного резерва, при нехватке товара шаг не меняется и повтор не списывает дважды',async()=>{
  const part='77777777-7777-7777-7777-777777777701';
  await pool.query("update line set process_id='stock',process_step=3,nomenclature_id=$2,quantity=10000 where id=$1",[id,part]);
  const a=await card();
  expect(a.route.reserve).toBe(true);
  expect((await step(a)).status).toBe(409);
  expect((await step(a,{reserve:true})).status).toBe(409);
  expect((await card()).step).toBe(3);
  await pool.query("insert into stock_move(nomenclature_id,kind,quantity) values ($1,'receipt',10000)",[part]);
  expect((await step(a,{reserve:true})).status).toBe(200);
  expect((await step(a,{reserve:true})).status).toBe(409);
  expect((await pool.query("select * from stock_move where line_id=$1 and kind='reserve'",[id])).rowCount).toBe(1);
  expect((await card()).step).toBe(4);
});
