import {test,expect,beforeEach} from 'bun:test';
import {seedRefs,seedExtra} from '../../db/seed.ts';
import {pool} from '../../src/db.ts';
import {request,USERS} from '../helpers/request.ts';

beforeEach(async()=>{await seedRefs();await seedExtra.clear()});
const q=async(sql:string,args:unknown[]=[])=> (await pool.query(sql,args)).rows;
const post=(path:string)=>request(path,{method:'POST',headers:{'content-type':'application/json'},body:'{}'},'admin');

test('M12 — неподписанная строка отменяет закрытие ведомости и все переходы',async()=>{
  const [o]=await q("insert into customer_order(number,operation,author_id) values ('DEL','sale',$1) returning id",[USERS.manager]);
  const [s]=await q("insert into shipment(number,status,customer_order_id) values ('S','shipped',$1) returning id",[o.id]);
  const ids=(await q(`insert into line(customer_order_id,operation,status,quantity,process_id,process_step,shipment_doc_id,signed_original)
    select $1,'sale','shipped',1,'delivery_split',15,$2,true from generate_series(1,3) returning id`,[o.id,s.id])).map(l=>l.id).sort();
  const close=()=>post('/shipments/'+s.id+'/close');
  await q('update line set signed_original=false where id=$1',[ids[2]]);
  expect((await close()).status).toBe(409);
  expect((await q('select status from shipment where id=$1',[s.id]))[0].status).toBe('shipped');
  expect(await q("select id from line where id=any($1) and process_step=15 and status='shipped'",[ids])).toHaveLength(3);
  const logs=()=>q("select id from audit_log where entity_id=any($1) and action='step'",[ids]);
  expect(await logs()).toHaveLength(0);
  await q('update line set signed_original=true where id=$1',[ids[2]]);
  expect((await close()).status).toBe(200);
  expect((await close()).status).toBe(409);
  expect(await logs()).toHaveLength(3);
  expect(await q("select id from line where id=any($1) and process_step=16 and status='closed'",[ids])).toHaveLength(3);
});

test('Отмена закупки — при поступлении одной из трёх позиций весь заказ остаётся подтверждённым',async()=>{
  const [o]=await q(`insert into supplier_order(number,status,operation,counterparty_id)
    values ('C','confirmed','purchase','66666666-6666-6666-6666-666666666604') returning id`);
  const rows=await q(`insert into line(supplier_order_id,operation,status,quantity,process_id,process_step,nomenclature_id)
    select $1,'sale','return',1,'cancel_supplier',8,'77777777-7777-7777-7777-777777777701' from generate_series(1,3) returning id`,[o.id]);
  await q(`insert into stock_move(nomenclature_id,warehouse_id,cell_id,kind,quantity,line_id)
    select nomenclature_id,'44444444-4444-4444-4444-444444444401','88888888-8888-8888-8888-888888888802','receipt',quantity,id from line where id=$1`,[rows[2].id]);
  const res=await post('/supplier-orders/'+o.id+'/cancel');
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({code:'receipt_exists'});
  expect((await q('select status from supplier_order where id=$1',[o.id]))[0].status).toBe('confirmed');
  expect(await q("select id from line where supplier_order_id=$1 and status='return'",[o.id])).toHaveLength(3);
});
