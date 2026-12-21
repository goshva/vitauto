import {beforeEach,expect,test} from 'bun:test';
import {pool} from '../../src/db.ts';
import {resetTo,seedRefs} from '../../db/seed.ts';
import {request,USERS} from '../helpers/request.ts';
import {encodeSession} from '../../src/session.ts';

const id='b0000000-0000-0000-0000-000000000001';
const wh='44444444-4444-4444-4444-444444444401';
const m2='11111111-aaaa-1111-1111-111111111112';
let nom:string;
const q=async(sql:string,args:unknown[]=[]) => (await pool.query(sql,args)).rows;
const api=(path:string,data:object,role='manager',method='POST')=>request(path,{
  method,headers:{'content-type':'application/json',...(role==='m2'?{cookie:'arm_session='+encodeSession({userId:m2,role:'manager'})}:{})},
  body:JSON.stringify(data)},role);
const reserve=(lineId=id)=>api('/supply/available',{lineId});
const free=(qty:number,role='manager',lineId=id)=>api('/stock/moves',{
  warehouseId:wh,nomenclatureId:nom,lineId,kind:'unreserve',quantity:String(qty)},role);
const receive=(qty:number)=>q("insert into stock_move(nomenclature_id,warehouse_id,kind,quantity) values($1,$2,'receipt',$3)",[nom,wh,qty]);
const parts=()=>q("select quantity::float qty,sale_price::float price,to_order,comment,coefficient from line where id=$1 or parent_line_id=$1 order by quantity",[id]);
const held=async()=>Number((await q("select coalesce(sum(case kind when 'reserve' then quantity when 'unreserve' then -quantity end),0) n from stock_move where line_id=$1",[id]))[0].n);
beforeEach(async()=>{
  await seedRefs();await resetTo('happy');
  await q("insert into app_user(id,login,password_hash,full_name,role) values($1,'w1-m2','disabled','М2','manager') on conflict(id) do nothing",[m2]);
  nom=(await q("update line set quantity=5,sale_price=2000,coefficient=null,comment='исходный',author_id=$2 where id=$1 returning nomenclature_id",[id,USERS.manager]))[0].nomenclature_id;
  await q('update customer_order set author_id=$2 where id=(select customer_order_id from line where id=$1)',[id,USERS.manager]);
  await q('delete from stock_move where nomenclature_id=$1',[nom]);
});
for(const [stock,expected] of [[0,0],[2,2],[5,5],[8,5]] as const) test('A01–05 остаток '+stock,async()=>{
  if(stock)await receive(stock);
  expect((await reserve()).status).toBe(200);
  expect((await reserve()).status).toBe(409);
  expect(await held()).toBe(expected);
  const rows=await parts();
  expect(rows.length).toBe(stock===2?2:1);
  expect(rows.reduce((s,r)=>s+r.qty*r.price,0)).toBe(10000);
  expect(rows.filter(r=>r.to_order).reduce((s,r)=>s+r.qty,0)).toBe(5-expected);
  for(const r of rows){expect(r.comment).toBe('исходный');expect(r.coefficient).toBeNull();}
  expect(await q('select id from supplier_order where customer_order_id=(select customer_order_id from line where id=$1)',[id])).toHaveLength(0);
});
test('M4 → M2 → M3, снятие владельцем, повторный резерв и автор в журнале',async()=>{
  await receive(5);
  const [start]=await q("update line set process_id='happy',process_step=4,status='ordered',supplier_order_id=null where id=$1 returning version",[id]);
  const command=async()=>({lineId:id,version:(await q('select version from line where id=$1',[id]))[0].version});
  expect((await api('/order-actions/reselect',{lineId:id,version:start.version},'m2')).status).toBe(403);
  expect((await api('/order-actions/reselect',await command())).status).toBe(200);
  const original=await command();
  expect((await api('/supply/available',{...original,expectedQty:4})).status).toBe(409);
  expect(await held()).toBe(0);
  expect((await api('/supply/available',{...original,full:true})).status).toBe(200);
  const route=async()=> (await q('select status,process_id,process_step from line where id=$1',[id]))[0];
  expect(await route()).toEqual({status:'reserve',process_id:'stock',process_step:4});
  expect((await api('/order-actions/release',await command(),'admin')).status).toBe(403);
  expect((await api('/order-actions/release',await command())).status).toBe(200);
  expect(await route()).toEqual({status:'new',process_id:'happy',process_step:3});
  expect((await api('/supply/available',original)).status).toBe(409);
  expect((await api('/supply/available',await command(),'admin')).status).toBe(200);
  expect(await held()).toBe(5);
  const audit=await q("select login,old_value,new_value from audit_log where entity_id=$1 and field='reserve_qty' order by at desc limit 3",[id]);
  expect(audit.map(r=>[r.login,r.old_value,r.new_value])).toEqual([['admin','0','5'],['manager','5','0'],['manager','0','5']]);
});
test('A06–07 конкурентное распределение и пополнение',async()=>{
  await receive(2);
  const pair=await Promise.all([reserve(),reserve()]);
  expect(pair.map(r=>r.status).sort()).toEqual([200,409]);
  const child=(await q('select id from line where parent_line_id=$1',[id]))[0].id;
  expect((await reserve(child)).status).toBe(409);
  await receive(1);
  expect((await reserve(child)).status).toBe(200);
  const [r]=await q("select sum(quantity) filter(where to_order)::float deficit,sum(quantity) filter(where status='reserve')::float held,sum(quantity*sale_price)::float total from line where customer_order_id=(select customer_order_id from line where id=$1)",[id]);
  expect(r).toEqual({deficit:2,held:3,total:10000});
});
test('B02–03 права шапки важнее автора строки',async()=>{
  await q('update line set author_id=$2 where id=$1',[id,m2]);
  const patch=(role:string)=>api('/lines/'+id,{field:'comment',value:'changed'},role,'PATCH');
  expect((await patch('m2')).status).toBe(403);
  expect((await patch('manager')).status).toBe(200);
  await q('update customer_order set author_id=null where id=(select customer_order_id from line where id=$1)',[id]);
  expect((await patch('manager')).status).toBe(403);
  expect((await patch('m2')).status).toBe(403);
});
test('D02–03 только владелец, частичное снятие, две конкурентные попытки',async()=>{
  await receive(3);await reserve();
  for(const role of ['m2','admin','storekeeper'])expect((await free(1,role)).status).toBe(403);
  expect((await free(1)).status).toBe(201);
  expect((await free(3)).status).toBe(409);
  const pair=await Promise.all([free(2),free(2)]);
  expect(pair.map(r=>r.status).sort()).toEqual([201,409]);
  expect(await held()).toBe(0);
  expect(await q("select id from stock_move where kind='unreserve' and line_id=$1",[id])).toHaveLength(2);
});
test('C03 и D05 отказ блокируется при чужом или неизвестном владельце',async()=>{
  await receive(5);await reserve();
  const cancel=()=>api('/lines/transition',{to:'cancelled',lineId:id});
  for(const [owner,status] of [[m2,403],[null,409],[USERS.manager,200]]){
    await q("update stock_move set author_id=$2 where line_id=$1 and kind='reserve'",[id,owner]);
    expect((await cancel()).status).toBe(Number(status));
    expect(await held()).toBe(status===200?0:5);
  }
  expect((await q('select status,deleted from line where id=$1',[id]))[0]).toEqual({status:'cancelled',deleted:false});
});
test('A08 дробные количества сохраняют цену и количество',async()=>{
  await q("update line set quantity=1.75,sale_price=120.34,coefficient=1.5 where id=$1",[id]);
  await receive(0.75);expect((await reserve()).status).toBe(200);
  const rows=await parts();
  expect(rows.map(r=>r.qty)).toEqual([0.75,1]);
  for(const r of rows){expect(Number(r.coefficient)).toBe(1.5);expect(r.price).toBe(120.34);}
});

test('B04 смешанный пакет отклоняется целиком, другой пользователь не видит выбор',async()=>{
  const [{id:second}]=await q("insert into customer_order(number,operation,author_id) values('W1-B04','sale',$1) returning id",[m2]);
  const [{id:foreign}]=await q("insert into line(customer_order_id,operation,status,quantity,nomenclature_id) values($1,'sale','new',1,$2) returning id",[second,nom]);
  await receive(6);
  await q('insert into line_selection(line_id,actor_id) values($1,$3),($2,$3)',[id,foreign,USERS.manager]);
  expect((await api('/supply/available',{},'m2')).status).toBe(409);
  expect((await api('/supply/available',{})).status).toBe(403);
  expect(await held()).toBe(0);
  expect(await q('select * from line_selection where actor_id=$1',[USERS.manager])).toHaveLength(2);
  for(const key of [id,foreign]) await api('/lines/'+key+'/mark',{marked:true});
  expect((await api('/lines/bulk-field',{field:'comment',value:'new'})).status).toBe(403);
  expect((await parts())[0].comment).toBe('исходный');
});
test('D01 два владельца одной детали на одном складе в обоих порядках',async()=>{
  const [{id:other}]=await q("insert into line(operation,status,quantity,nomenclature_id) values('sale','reserve',3,$1) returning id",[nom]);
  await receive(5);
  for(const reverse of [false,true]){
    const lots:[[string,string|undefined,number],[string,string,number]]=[[id,USERS.manager,2],[other,m2,3]];
    for (const [line,owner,n] of reverse?lots.reverse():lots)
      await q("insert into stock_move(nomenclature_id,warehouse_id,kind,quantity,line_id,author_id) values($1,$2,'reserve',$3,$4,$5)",[nom,wh,n,line,owner]);
    expect((await free(2)).status).toBe(201);
    expect((await free(2)).status).toBe(409);
    expect(await held()).toBe(0);
    expect((await free(3,'m2',other)).status).toBe(201);
  }
});
test('A07 ошибка записи части откатывает движение и изменение строки',async()=>{
  await receive(2);
  await q("alter table line add constraint w1_test_rollback check (parent_line_id is null) not valid");
  try{
    expect((await reserve()).status).toBe(500);
    expect(await held()).toBe(0);
    expect((await parts()).map(r=>r.qty)).toEqual([5]);
  }finally{await q('alter table line drop constraint w1_test_rollback');}
});
test('C02 отмена закупки менеджером сохраняет клиентскую потребность',async()=>{
  const res=await api('/supplier-orders',{lineId:id,supplierId:'66666666-6666-6666-6666-666666666604'});
  expect(res.status).toBe(201);
  const order=(await res.json() as {id:string}).id;
  expect((await api('/supplier-orders/'+order,{},'manager','DELETE')).status).toBe(200);
  expect((await q('select deleted,status,supplier_order_id from line where id=$1',[id]))[0]).toEqual({deleted:false,status:'new',supplier_order_id:null});
});

test('D03 снятие по строке сохраняет адрес единственного резерва',async()=>{
  const cell='88888888-8888-8888-8888-888888888802';
  await q("insert into stock_move(nomenclature_id,warehouse_id,cell_id,kind,quantity) values($1,$2,$3,'receipt',5)",[nom,wh,cell]);
  expect((await reserve()).status).toBe(200);
  expect((await free(2)).status).toBe(201);
  expect(await q("select cell_id from stock_move where line_id=$1 and kind='unreserve'",[id])).toEqual([{cell_id:cell}]);
  expect(await held()).toBe(3);
});

test('A07 две строки конкурируют за один остаток без двойного резерва',async()=>{
  const [{id:second}]=await q("insert into line(customer_order_id,operation,status,quantity,nomenclature_id,sale_price) select customer_order_id,'sale','new',5,nomenclature_id,sale_price from line where id=$1 returning id",[id]);
  await receive(2);
  const responses=await Promise.all([reserve(id),reserve(second)]);
  expect(responses.map(r=>r.status)).toEqual([200,200]);
  expect(await q("select sum(quantity) filter(where to_order)::float deficit,sum(quantity*sale_price)::float total from line where customer_order_id=(select customer_order_id from line where id=$1)",[id])).toEqual([{deficit:8,total:20000}]);
  expect(await q("select sum(reserved)::float held,min(on_hand-reserved)::float free from stock_balance where nomenclature_id=$1",[nom])).toEqual([{held:2,free:0}]);
});
