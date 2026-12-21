import {beforeEach,expect,test} from 'bun:test';
import {request,USERS} from '../helpers/request.ts';
import {seedRefs,resetTo,seedProcess} from '../../db/seed.ts';
import {pool} from '../../src/db.ts';

const id='b0000000-0000-0000-0000-000000000001';
const sold='b0000000-0000-0000-0000-000000000008';
const wh='44444444-4444-4444-4444-444444444401';
const cell='88888888-8888-8888-8888-888888888802';
const small='99999999-9999-9999-9999-999999999902';
const big='99999999-9999-9999-9999-999999999903';
const vendor='66666666-6666-6666-6666-666666666604';
const q=async(sql:string,args:unknown[]=[]) => (await pool.query(sql,args)).rows;
const post=(path:string,data:object={},role='manager')=>request(path,{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(data)},role);
const get=async(path:string,role='manager')=>await (await request(path,{},role)).json() as any;
const result=async(r:Response,status:number)=>{
  const body=await r.json() as any;
  expect(r.status,JSON.stringify(body)).toBe(status);
  return body;
};
let order:string;
beforeEach(async()=>{
  await seedRefs();await resetTo('happy');
  const [l]=await q('update line set quantity=5,sale_price=100,warehouse_id=$2,cell_id=$3 where id=$1 returning customer_order_id',[id,wh,cell]);
  order=l.customer_order_id;
  await q('update customer_order set author_id=$2 where id=$1',[order,USERS.manager]);
});

test('Оплата распределяется по двум строкам, отмена сохраняет историю',async()=>{
  const [second]=await q("insert into line(customer_order_id,operation,status,quantity,sale_price) values($1,'sale','new',1,200) returning id",[order]);
  const [bill]=await q("insert into invoice(kind,amount,status,paid_at,customer_order_id) values('outgoing',600,'paid',now(),$1) returning id",[order]);
  const pay=(lineId:string,amount:string,requestId=crypto.randomUUID(),role='manager')=>post('/order-actions/allocate',{lineId,amount,invoiceId:bill.id,requestId},role);
  const key=crypto.randomUUID();
  await result(await pay(id,'100',key,'storekeeper'),403);
  await result(await pay(id,'501'),409);
  await result(await pay(id,'400',key),201);
  await result(await pay(id,'400',key),409);
  await result(await pay(second.id,'200'),201);
  await result(await pay(id,'1'),409);
  expect(Number((await get('/lines/'+id)).customerPaid)).toBe(400);
  expect(Number((await get('/lines/'+second.id)).customerPaid)).toBe(200);
  expect(await get('/lines/'+id,'storekeeper')).not.toHaveProperty('customerPaid');
  await result(await post('/order-actions/reverse',{id:key}),200);
  await result(await post('/order-actions/reverse',{id:key}),409);
  expect(Number((await get('/lines/'+id)).customerPaid)).toBe(0);
  const attempts=await Promise.all([pay(id,'350'),pay(id,'350')]);
  expect(attempts.map(r=>r.status).sort()).toEqual([201,409]);
});

test('Несколько счетов делят лимит строки, оплата поставщику учитывается отдельно',async()=>{
  const [so]=await q("insert into supplier_order(number,operation,status,counterparty_id) values('SO-PAY','purchase','received',$1) returning id",[vendor]);
  await q('update line set supplier_order_id=$2,cost_price=60 where id=$1',[id,so.id]);
  const [a,b]=await q("insert into invoice(kind,amount,status,paid_at,customer_order_id) values('outgoing',450,'paid',now(),$1),('outgoing',450,'paid',now(),$1) returning id",[order]);
  const [incoming]=await q("insert into invoice(kind,amount,status,paid_at,supplier_order_id) values('incoming',400,'paid',now(),$1) returning id",[so.id]);
  const allocate=(invoiceId:string,amount:string)=>post('/order-actions/allocate',{lineId:id,amount,invoiceId,requestId:crypto.randomUUID()});
  await result(await allocate(a.id,'400'),201);
  await result(await allocate(b.id,'101'),409);
  await result(await allocate(b.id,'100'),201);
  await result(await allocate(incoming.id,'301'),409);
  await result(await allocate(incoming.id,'300'),201);
  const line=await get('/lines/'+id);
  expect(Number(line.customerPaid)).toBe(500);
  expect(Number(line.supplierPaid)).toBe(300);
});

test('Личное напоминание по заказу видно исполнителю до выполнения',async()=>{
  const p={orderId:order,title:'Проверить приёмку',assigneeId:USERS.storekeeper,due:'2026-01-01T10:00:00+03:00'};
  const task=await result(await post('/order-actions/reminders',p),201);
  const due=async()=>await (await request('/order-actions/due',{},'storekeeper')).text();
  expect(await due()).toContain('1');
  const html=await (await request('/order-actions?order='+order,{},'storekeeper')).text();
  expect(html).toContain(p.title);expect(html).not.toContain('Распределено по строке');
  expect((await request('/order-actions',{},'mechanic')).status).toBe(403);
  await result(await post('/order-actions/done',task),409);
  await result(await post('/order-actions/done',task,'storekeeper'),200);
  expect(await due()).toBe('');
  const other=await result(await post('/order-actions/reminders',p),201);
  await result(await post('/order-actions/cancel',other,'storekeeper'),409);
  await result(await post('/order-actions/cancel',other),200);
  expect(await due()).toBe('');
  await result(await post('/order-actions/done',other,'storekeeper'),409);
});

test('Приёмка в выбранную зону, запрет расхода в другой зоне и повторная отгрузка',async()=>{
  const [r]=await q("insert into receipt(number,warehouse_id,operation,posted) values('W2-R',$1,'purchase',false) returning id",[wh]);
  await q("update line set status='ordered',receipt_id=$2,process_id=null,process_step=null where id=$1",[id,r.id]);
  await result(await post('/receipts/'+r.id+'/post?zoneId='+wh,{},'storekeeper'),409);
  await result(await post('/receipts/'+r.id+'/post?zoneId='+big,{},'storekeeper'),200);
  const [s]=await q("insert into shipment(number,warehouse_id,operation,status) values('W2-S',$1,'sale','new') returning id",[wh]);
  await q("update line set status='ready_to_ship',shipment_doc_id=$2 where id=$1",[id,s.id]);
  const ship=(zone:string)=>post('/shipments/'+s.id+'/ship?zoneId='+zone,{},'storekeeper');
  await result(await ship(small),409);
  expect(await q("select id from stock_move where kind='expense' and line_id=$1",[id])).toHaveLength(0);
  await result(await ship(big),200);
  await result(await ship(big),409);
  expect(await q("select kind,c.zone_id from stock_move m join storage_cell c on c.id=m.cell_id where m.line_id=$1 order by m.kind::text",[id]))
    .toEqual([{kind:'expense',zone_id:big},{kind:'receipt',zone_id:big}]);
});

test('Частичный возврат 1 из 5, связанная закупка и однократное списание поставщику',async()=>{
  await seedProcess('return');
  const [so]=await q("insert into supplier_order(number,operation,status,counterparty_id) values('SO-W2','purchase','received',$1) returning id",[vendor]);
  await q("update line set quantity=5,supplier_id=$2,supplier_order_id=$3,warehouse_id=$4,cell_id=$5 where id=$1",[sold,vendor,so.id,wh,cell]);
  await q('update stock_move set quantity=5 where line_id=$1',[sold]);
  await post('/lines/'+sold+'/mark',{marked:true},'admin');
  await result(await post('/returns',{kind: 'client', warehouseConfirmed: true}),409);
  const make=(quantity:string)=>post('/returns',{kind: 'client', warehouseConfirmed: true,lineIds:[sold],quantity},'storekeeper');
  const unconfirmed=await post('/returns',{kind:'client',lineIds:[sold],quantity:'1'},'storekeeper');
  expect(unconfirmed.status).toBe(409);
  expect((await unconfirmed.json()).code).toBe('warehouse_confirmation_required');
  await result(await make('6'),409);
  const r=await result(await make('1'),201);
  expect(await q("select marked from line_mark where id=$1",[sold])).toEqual([{marked:true}]);
  await result(await post('/returns/'+r.id+'/accept',{},'storekeeper'),200);
  const balance=async()=>Number((await q("select sum(case when kind in ('receipt','return') then quantity else -quantity end) qty from stock_move where line_id=$1",[sold]))[0].qty);
  expect(await balance()).toBe(1);
  const requestSupplier=()=>post('/returns',{kind:'supplier',sourceReturnId:r.id});
  const [other]=await q("insert into supplier_order(number,operation,status,counterparty_id) values('SO-W2-2','purchase','received',$1) returning id",[vendor]);
  await q("insert into line(parent_line_id,supplier_order_id,nomenclature_id,operation,status,quantity) select id,$2,nomenclature_id,'purchase','new',1 from line where id=$1",[sold,other.id]);
  await result(await requestSupplier(),409);
  const choose=(supplierOrderId:string)=>post('/returns',{kind:'supplier',sourceReturnId:r.id,supplierOrderId});
  await result(await choose(crypto.randomUUID()),409);
  // После открытия карточки принятая деталь может уйти в чужой резерв.
  const [held]=await q(`insert into stock_move(kind,quantity,warehouse_id,cell_id,batch_id,nomenclature_id,line_id,author_id)
    select 'reserve',1,warehouse_id,cell_id,batch_id,nomenclature_id,id,$2 from line where id=$1 returning id`,[sold,USERS.storekeeper]);
  await result(await choose(so.id),409);
  expect(await q('select id from return_order where source_return_id=$1',[r.id])).toHaveLength(0);
  await q('delete from stock_move where id=$1',[held.id]);
  const supplier=await result(await choose(so.id),201);
  await result(await requestSupplier(),409);
  const details=await get('/returns/'+supplier.id);
  expect(details.header.counterparty_id).toBe(vendor);
  expect(details.lines[0]).toMatchObject({supplier_order_id:so.id,quantity:'1.000'});
  const issue=()=>post('/returns/'+supplier.id+'/supplier',{},'storekeeper');
  const both=await Promise.all([issue(),issue()]);
  expect(both.map(r=>r.status).sort()).toEqual([200,409]);
  expect(await balance()).toBe(0);
  expect(await get('/lines/'+sold)).toMatchObject({quantity:'5.00',shippedQty:'5.000',returnedQty:'1.000'});
  await result(await post('/returns/'+supplier.id+'/close'),200);
  await result(await make('5'),409);
  expect((await get('/lines/'+sold)).status).toBe('shipped');
  const next=await result(await post('/returns',{kind: 'client', warehouseConfirmed: true,lineIds:[sold]}),201);
  expect((await get('/returns/'+next.id)).lines[0].quantity).toBe('4.000');
});

test('Снятие резерва в заказе доступно только владельцу и не повторяется',async()=>{
  const [l]=await q("update line set status='reserve' where id=$1 returning nomenclature_id,version",[id]);
  await q(`insert into stock_move(kind,quantity,warehouse_id,cell_id,nomenclature_id,line_id,author_id)
    select k,5,$1,$2,$3,$4,$5 from unnest(array['receipt','reserve']) k`,[wh,cell,l.nomenclature_id,id,USERS.manager]);
  const release=(role:string)=>post('/order-actions/release',{lineId:id,version:l.version},role);
  await result(await release('admin'),403);
  const two=await Promise.all([release('manager'),release('manager')]);
  expect(two.map(x=>x.status).sort()).toEqual([200,409]);
  expect((await get('/lines/'+id)).status).toBe('new');
  expect(Number((await get('/lines/'+id)).reserveQty)).toBe(0);
  expect(await q("select id from stock_move where line_id=$1 and kind='unreserve'",[id])).toHaveLength(1);
});

test('Исправление подбора M2 сохраняет факт и блокируется после движения',async()=>{
  const [l]=await q("update line set process_id='happy',process_step=3,status='new' where id=$1 returning nomenclature_id,version",[id]);
  const [other]=await q("select id from nomenclature where id<>$1 and kind='good' and not inactive and deleted_at is null limit 1",[l.nomenclature_id]);
  const data={confirmed:true,version:l.version,previousId:l.nomenclature_id,nomenclatureId:other.id};
  const link='/ui/lines/'+id+'/catalog';
  const original=await q('select * from line_fact where id=$1',[id]);
  await result(await post(link,data,'storekeeper'),403);
  await result(await post(link,data),200);
  await result(await post(link,data),409);
  expect(await q('select * from line_fact where id=$1',[id])).toEqual(original);
  await q("insert into stock_move(kind,quantity,nomenclature_id,line_id,author_id) values('receipt',1,$1,$2,$3)",[other.id,id,USERS.storekeeper]);
  await result(await post(link,{...data,version:l.version+1,previousId:other.id,nomenclatureId:l.nomenclature_id}),409);
  expect((await q('select nomenclature_id from line where id=$1',[id]))[0].nomenclature_id).toBe(other.id);
});

test('Прямой возврат из приёмки без клиентской отгрузки, частичная выдача, защита от дубля',async()=>{
  const [so]=await q("insert into supplier_order(number,operation,status,counterparty_id) values('SO-DIRECT','purchase','received',$1) returning id",[vendor]);
  const [r]=await q("insert into receipt(number,warehouse_id,operation,posted,counterparty_id) values('DIRECT',$1,'purchase',false,$2) returning id",[wh,vendor]);
  await q("update line set supplier_id=$2,supplier_order_id=$3,receipt_id=$4,status='ordered',process_id=null,process_step=null where id=$1",[id,vendor,so.id,r.id]);
  const data=async()=>({kind:'supplier',receiptId:r.id,lineIds:[id],supplierOrderId:so.id,quantity:'2',
    lineVersion:(await q('select version from line where id=$1',[id]))[0].version});
  await result(await post('/returns',await data()),409);
  await result(await post('/receipts/'+r.id+'/post?zoneId='+big,{},'storekeeper'),200);
  const payload=await data();
  await result(await post('/returns',payload,'mechanic'),403);
  await result(await post('/returns',{...payload,quantity:'6'}),409);
  await result(await post('/returns',{...payload,supplierOrderId:crypto.randomUUID()}),409);
  const doc=await result(await post('/returns',payload),201);
  await result(await post('/returns',await data()),409);
  const endpoint='/returns/'+doc.id;
  await result(await post(endpoint+'/close'),409);
  const issue=()=>post(endpoint+'/supplier',{},'storekeeper');
  const [hold]=await q(`insert into stock_move(kind,quantity,warehouse_id,cell_id,batch_id,nomenclature_id,line_id,author_id)
    select 'reserve',5,warehouse_id,cell_id,batch_id,nomenclature_id,id,$2 from line where id=$1 returning id`,[id,USERS.storekeeper]);
  await result(await issue(),409);
  expect((await get(endpoint)).header.status).toBe('accepted');
  await q('delete from stock_move where id=$1',[hold.id]);
  const responses=await Promise.all([issue(),issue()]);
  expect(responses.map(r=>r.status).sort()).toEqual([200,409]);
  await result(await post(endpoint+'/close'),200);
  expect(await q("select kind,quantity from stock_move where line_id=$1 and kind in ('expense','return','write_off')",[id]))
    .toEqual([{kind:'write_off',quantity:'2.000'}]);
  expect(await q('select return_id,quantity from line where id=$1',[id])).toEqual([{return_id:null,quantity:'5.00'}]);
  await result(await post('/returns',{...await data(),quantity:'4'}),409);
  await q(`insert into stock_move(kind,quantity,warehouse_id,cell_id,batch_id,nomenclature_id,line_id,author_id)
    select 'expense',1,warehouse_id,cell_id,batch_id,nomenclature_id,id,$2 from line where id=$1`,[id,USERS.storekeeper]);
  await result(await post('/returns',await data()),409);
});
