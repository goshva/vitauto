import { beforeEach,expect,test } from 'bun:test';
import { request,USERS } from '../helpers/request.ts';
import { resetTo,seedRefs } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';

const id='b0000000-0000-0000-0000-000000000001';
const second='b0000000-0000-0000-0000-000000000002';
const payload={number:'ОТ-4242',date:'2026-06-18',confirmed:true};
const send=(line:string,body:object,version=1,role='admin')=>request('/ui/lines/'+line+'/shipment',{
  method:'POST',headers:{'content-type':'application/json','if-match':String(version)},body:JSON.stringify(body),
},role);
const card=async(line:string,role='admin')=>await (await request('/ui/lines/'+line+'/card',{},role)).json() as any;
beforeEach(async()=>{
  await seedRefs();
  await resetTo('happy');
  await pool.query(`insert into line(id,operation,customer_order_id,customer_id,status,quantity)
    select $1,operation,customer_order_id,customer_id,status,1 from line where id=$2`,[second,id]);
});

test('Черновик отгрузки, выбор из списка, две строки, подтверждение и аудит без складского движения',async()=>{
  const before=await card(id);
  expect(before.shipment.options).toEqual([]);
  expect((await card(id,'manager')).shipment).toBeNull();
  const result=await send(id,payload,before.version);
  expect(result.status,await result.clone().text()).toBe(200);
  const doc=await result.json() as any;
  const after=await card(id);
  expect(after.shipment).toBeNull();
  expect(after.cells.find((c:any)=>c.id==='shipment_date').value).toBe('18.06.2026');
  expect(after.cells.find((c:any)=>c.id==='shipment_number').value).toBe(payload.number);
  expect(after.statusTitle).toBe(before.statusTitle);
  expect((await send(second,payload)).status).toBe(409);
  const opt=(await card(second)).shipment.options[0];
  expect(opt.id).toBe(doc.id);
  const attach={...payload,shipmentId:opt.id,shipmentVersion:opt.version};
  expect((await send(second,{...attach,date:'2026-06-19'})).status).toBe(409);
  expect((await send(second,attach)).status).toBe(200);
  expect((await pool.query('select id from line where shipment_doc_id=$1',[doc.id])).rowCount).toBe(2);
  expect((await pool.query('select id from shipment')).rowCount).toBe(1);
  expect((await pool.query('select id from stock_move where line_id=$1',[id])).rowCount).toBe(0);
  const ship=await request('/shipments/'+doc.id+'/ship',{method:'POST',headers:{'content-type':'application/json'},body:'{}'},'storekeeper');
  expect(ship.status).toBe(409);
  expect(await ship.json()).toMatchObject({code:'insufficient_stock'});
  expect((await pool.query("select id from audit_log where entity_id=$1 and user_id=$2 and details->>'confirmed'='true'",[doc.id,USERS.admin])).rowCount).toBe(2);
});

test('Запрет чужого заказа, ошибочной даты, пропуска подтверждения и устаревшей версии',async()=>{
  const {version}=await card(id);
  expect((await send(id,payload,version,'manager')).status).toBe(403);
  expect((await send(id,{...payload,confirmed:false},version)).status).toBe(400);
  expect((await send(id,{...payload,date:'2026-02-31'},version)).status).toBe(400);
  expect((await send(id,payload,version+1)).status).toBe(409);
  expect((await pool.query('select id from shipment')).rowCount).toBe(0);
  const doc=await (await send(id,payload,version)).json() as any;
  await pool.query('update line set customer_order_id=null where id=$1',[second]);
  expect((await card(second)).shipment.options).toEqual([]);
  expect((await send(second,{...payload,shipmentId:doc.id,shipmentVersion:1})).status).toBe(409);
  expect((await send(id,{...payload,number:'ОТ-2'},version+1)).status).toBe(409);
});

test('Можно дописать номер связанного документа, сохранив дату и статус',async()=>{
  const doc=await (await send(id,payload,(await card(id)).version)).json() as any;
  await pool.query("update shipment set number=null,status='shipped' where id=$1",[doc.id]);
  const current=await card(id);
  const linked=current.shipment.linked;
  const fix={...payload,shipmentId:linked.id,shipmentVersion:linked.version,number:'ОТ-222'};
  expect((await send(id,{...fix,date:'2026-06-19'},current.version)).status).toBe(409);
  expect((await send(id,fix,current.version)).status).toBe(200);
  expect((await pool.query('select number,status from shipment where id=$1',[doc.id])).rows[0])
    .toEqual({number:'ОТ-222',status:'shipped'});
});

const plan = (field:string,value:string|null,version:number,role='admin') =>
  request('/lines/'+id,{method:'PATCH',headers:{'content-type':'application/json','if-match':String(version)},
    body:JSON.stringify({field,value,confirmed:true})},role);

test('Реквизиты сохраняются по одному, после привязки изменять их нельзя',async()=>{
  const {version}=await card(id);
  expect((await plan('planned_shipment_number',payload.number,version,'storekeeper')).status).toBe(403);
  expect((await plan('planned_shipment_date','2026-02-31',version)).status).toBe(400);
  expect((await plan('planned_shipment_number','x\ny',version)).status).toBe(400);
  expect((await plan('planned_shipment_number',payload.number,version)).status).toBe(200);
  expect((await plan('planned_shipment_date',payload.date,version)).status).toBe(409);
  expect((await plan('planned_shipment_date',payload.date,version+1)).status).toBe(200);
  expect((await card(id)).shipment).toMatchObject({plannedDate:payload.date,plannedNumber:payload.number});
  expect((await pool.query('select id from shipment')).rowCount).toBe(0);
  expect((await send(id,{...payload,number:'другой'},version+2)).status).toBe(409);
  expect((await pool.query('select id from shipment')).rowCount).toBe(0);
  const created=await send(id,payload,version+2);
  expect(created.status).toBe(200);
  expect((await pool.query(`select s.number,s.date::date::text as date,l.planned_shipment_date,l.planned_shipment_number
    from line l join shipment s on s.id=l.shipment_doc_id where l.id=$1`,[id])).rows[0]).toEqual({
    number:payload.number,date:payload.date,planned_shipment_date:null,planned_shipment_number:null});
  expect((await plan('planned_shipment_number','замена',version+3)).status).toBe(409);
});

test('Можно очистить дату, не затрагивая номер и не создавая документ',async()=>{
  const {version}=await card(id);
  expect((await plan('planned_shipment_date',payload.date,version)).status).toBe(200);
  expect((await plan('planned_shipment_number','  ОТ-55  ',version+1)).status).toBe(200);
  expect((await plan('planned_shipment_date',null,version+2)).status).toBe(200);
  expect((await card(id)).shipment).toMatchObject({plannedDate:null,plannedNumber:'ОТ-55',linked:null});
});
