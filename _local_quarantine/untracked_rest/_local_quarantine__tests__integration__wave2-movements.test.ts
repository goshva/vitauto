import {beforeEach,expect,test} from 'bun:test';
import {request,USERS} from '../helpers/request.ts';
import {seedRefs,resetTo} from '../../db/seed.ts';
import {pool} from '../../src/db.ts';

const id='b0000000-0000-0000-0000-000000000001';
const wh='44444444-4444-4444-4444-444444444401';
const cell='88888888-8888-8888-8888-888888888802';
const q=async(sql:string,args:unknown[]=[]) => (await pool.query(sql,args)).rows;
const get=async(line=id,role='manager')=>await (await request('/lines/'+line,{},role)).json() as any;
let nom:string,order:string;
beforeEach(async()=>{
  await seedRefs();
  await resetTo('happy');
  const [l]=await q('update line set quantity=5,warehouse_id=$2,cell_id=$3 where id=$1 returning nomenclature_id,customer_order_id',[id,wh,cell]);
  nom=l.nomenclature_id;order=l.customer_order_id;
  await q('update customer_order set author_id=$2 where id=$1',[order,USERS.manager]);
  await q('delete from stock_move where nomenclature_id=$1',[nom]);
});
const move=(kind:string,n:number,line=id,where=cell)=>q(`insert into stock_move
  (line_id,nomenclature_id,warehouse_id,cell_id,author_id,kind,quantity) values($1,$2,$3,$4,$5,$6,$7)`,
  [line,nom,wh,where,USERS.manager,kind,n]);

test('W2-10 в одной ячейке у двух заказов разные резервы',async()=>{
  const [other]=await q("insert into customer_order(number,operation) values('OTHER-W2','sale') returning id");
  const [b]=await q("insert into line(customer_order_id,operation,status,quantity,warehouse_id,cell_id,nomenclature_id) values($1,'sale','reserve',3,$2,$3,$4) returning id",[other.id,wh,cell,nom]);
  await move('receipt',5);await move('reserve',2);await move('reserve',3,b.id);
  expect(Number((await get()).reserveQty)).toBe(2);
  expect(Number((await get(b.id)).reserveQty)).toBe(3);
  await move('unreserve',1);
  expect(Number((await get()).reserveQty)).toBe(1);
  expect(Number((await get(b.id)).reserveQty)).toBe(3);
});

test('W2-10 счёт, фактическая оплата, отмена и видимость',async()=>{
  const [so]=await q("insert into supplier_order(number,operation,status) values('W2-S','purchase','confirmed') returning id");
  await q('update line set supplier_order_id=$2 where id=$1',[id,so.id]);
  await q(`insert into invoice(kind,status,customer_order_id,supplier_order_id,paid_at,amount) values
    ('outgoing','draft',$1,null,null,500),('outgoing','sent',$1,null,null,200),
    ('outgoing','paid',$1,null,now(),300),('incoming','sent',null,$2,null,100)`,[order,so.id]);
  expect((await get()).paidStatus).toBe('Клиент 1/2 · Поставщику 0/1');
  expect(await get(id,'storekeeper')).not.toHaveProperty('paidStatus');
  await q("update invoice set status='paid',paid_at=now() where customer_order_id=$1 and status='sent'",[order]);
  expect((await get()).paidStatus).toContain('Клиент 2/2');
  await q('update invoice set deleted_at=now() where customer_order_id=$1',[order]);
  expect((await get()).paidStatus).toBe('Поставщику 0/1');
});

test('W2-10 частичные приходы, отгрузка и возврат не затирают друг друга',async()=>{
  for (const n of [2,3]){
    const [r]=await q("insert into receipt(number,operation,posted) values($1,'purchase',false) returning id",['W2-'+n]);
    const [b]=await q("insert into line(operation,parent_line_id,quantity,nomenclature_id,receipt_id) values('purchase',$1,$2,$3,$4) returning id",[id,n,nom,r.id]);
    await move('receipt',n,b.id);
    expect(Number((await get()).receivedQty)).toBe(n===2?0:2);
    await q('update receipt set posted=true where id=$1',[r.id]);
  }
  expect(Number((await get()).receivedQty)).toBe(5);
  expect(Number((await get()).shippedQty)).toBe(0);
  await move('expense',5);await move('return',1);
  expect(await get()).toMatchObject({shippedQty:'5.000',returnedQty:'1.000'});
  const html=await (await request('/lines?tasks=all',{headers:{accept:'text/html'}},'manager')).text();
  for(const key of ['receivedQty','shippedQty','returnedQty'])expect(html).toContain('data-movement="'+key+'"');
  await q("update receipt set posted=false where number='W2-3'");
  expect(Number((await get()).receivedQty)).toBe(2);
});

const post=(path:string,data:object)=>request(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)},'manager');
test('W2-11 резерв берётся только из выбранной зоны, дефицит сохраняется',async()=>{
  const zoneId='99999999-9999-9999-9999-999999999902';
  await move('receipt',2);
  await move('receipt',7,id,'88888888-8888-8888-8888-888888888801');
  const html=await (await request('/ui/supply/'+id+'/stock',{},'manager')).text();
  expect(html).toContain('data-zone="'+zoneId+'"');
  expect((await post('/supply/available',{lineId:id,zoneId:wh})).status).toBe(409);
  expect(Number((await get()).reserveQty)).toBe(0);
  const r=await post('/supply/available',{lineId:id,zoneId});
  expect(r.status).toBe(200);
  expect(await r.json()).toMatchObject({reservedQty:2,backordered:1});
  expect(await q("select cell_id,quantity::int from stock_move where line_id=$1 and kind='reserve'",[id])).toEqual([{cell_id:cell,quantity:2}]);
  expect(await q('select quantity::int from line where parent_line_id=$1 and to_order',[id])).toEqual([{quantity:3}]);
});

test('W2-12 изменение цены или срока до подтверждения не создаёт закупку',async()=>{
  const supplierId='66666666-6666-6666-6666-666666666604';
  const [offer]=await q('insert into supplier_offer(nomenclature_id,supplier_id,price,delivery_days) values($1,$2,456,3) returning id',[nom,supplierId]);
  const buy=(price:string,days:number)=>post('/supplier-orders',{supplierId,lineId:id,offerId:offer.id,offerTerms:{price,days},receiptDate:'2026-12-24'});
  try {
    expect((await buy('450',3)).status).toBe(409);
    expect((await buy('456',2)).status).toBe(409);
    expect(await q('select id from supplier_order where customer_order_id=$1',[order])).toHaveLength(0);
    const ok=await buy('456',3);
    expect(ok.status).toBe(201);
    expect(await q("select l.supplier_offer_id,l.cost_price::int price,so.receipt_date::date::text due from line l join supplier_order so on so.id=l.supplier_order_id where l.id=$1",[id]))
      .toEqual([{supplier_offer_id:offer.id,price:456,due:'2026-12-24'}]);
  } finally {await q('update supplier_offer set deleted_at=now() where id=$1',[offer.id]);}
});
