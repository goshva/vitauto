import {afterEach,beforeEach,expect,test} from 'bun:test';
import {pool} from '../../src/db.ts';
import {resetTo,seedRefs} from '../../db/seed.ts';
import {request} from '../helpers/request.ts';

const id='b0000000-0000-0000-0000-000000000001';
const supplierId='66666666-6666-6666-6666-666666666604';
const card=async(line=id)=>await (await request('/ui/lines/'+line+'/card',{},'manager')).json() as any;
const post=(url:string,body:object,role='manager')=>request(url,{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(body)},role);
const move=(c:any,extra:object={},role='manager')=>post('/lines/step',{dir:'next',confirmed:true,
  line:{id:c.id,version:c.version,step:c.step,process:c.process},reserve:c.route.reserve,...extra},role);
const choice=(c:any)=>{
  const v=c.vendors.find((x:any)=>x.price==='800.00' && x.id===supplierId);
  return {stock:c.route.mixed.stock,buy:c.route.mixed.buy,supplierId,offerId:v.offerId,price:v.price,days:v.days};
};
const receive=(qty:number)=>pool.query(`insert into stock_move(kind,nomenclature_id,quantity,line_id)
  select 'receipt',nomenclature_id,$2,id from line where id=$1`,[id,qty]);
let createdOffer:string|undefined;
afterEach(async()=>{
  if(createdOffer) await pool.query('update supplier_offer set deleted_at=now() where id=$1',[createdOffer]);
  createdOffer=undefined;
});
beforeEach(async()=>{
  await seedRefs();
  await resetTo('happy');
  // W1: коммерческие изменения требуют реального автора клиентского заказа.
  await pool.query("update customer_order set author_id='11111111-aaaa-1111-1111-111111111102' where number='TEST-HAPPY-001'");
  await pool.query(`update line set process_id='mixed_order',process_step=3,quantity=2,
    supplier_id=null,cost_price=null where id=$1`,[id]);
  createdOffer=(await pool.query(`insert into supplier_offer(nomenclature_id,supplier_id,price,delivery_days)
    select nomenclature_id,$2,800,2 from line where id=$1
    on conflict do nothing returning id`,[id,supplierId])).rows[0]?.id;
});

test('Нет остатка — M2 → M4 с заказом на 2 шт. без фиктивного резерва',async()=>{
  const c=await card(),mixedBuy=choice(c);
  expect(c.route.next.nodes).toEqual(['M4']);
  expect((await move(c,{mixedBuy},'storekeeper')).status).toBe(409);
  expect((await move(c,{mixedBuy:{...mixedBuy,price:'1'}})).status).toBe(409);
  expect((await move(c,{mixedBuy})).status).toBe(200);
  expect((await move(c,{mixedBuy})).status).toBe(409);
  const m4=await card();
  expect(m4.nodes).toEqual(['M4']);
  expect(m4.timeline.previous).toBe(3);
  expect(m4.supplierOrder.status).toBe('new');
  expect(m4.transfer).toBeNull();
  expect((await pool.query("select 1 from stock_move where line_id=$1 and kind='reserve'",[id])).rowCount).toBe(0);
  expect((await move(m4)).status).toBe(200);
  expect((await card()).nodes).toEqual(['P1']);
});

test('Частичный остаток — две строки одного заказа, закупка только на дефицит',async()=>{
  await receive(1);
  const c=await card(),mixedBuy=choice(c);
  expect(mixedBuy.stock).toBe(1);
  expect(mixedBuy.buy).toBe(1);
  const r=await move(c,{mixedBuy});
  expect(r.status).toBe(200);
  const {mixedOrder}=await r.json() as any;
  const a=await card(),b=await card(mixedOrder.lineId);
  expect(a.itemCount).toBe(2);
  expect(a.nodes).toEqual(['M3']);
  expect(b.nodes).toEqual(['M4']);
  expect(b.timeline.previous).toBe(3);
  expect(Number(a.item.quantity)).toBe(1);
  expect(Number(b.item.quantity)).toBe(1);
  expect(a.supplierOrder).toBeFalsy();
  expect(b.supplierOrder.number).toBe(mixedOrder.number);
  expect(a.route.waitingLine).toBe(b.id);
  expect((await move(a)).status).toBe(409);
  expect((await move(b)).status).toBe(200);
  await pool.query("update line set process_step=11 where id=$1",[b.id]);
  expect((await move(await card())).status).toBe(409);
  await pool.query(`insert into stock_move(kind,nomenclature_id,quantity,line_id)
    select k,nomenclature_id,quantity,id from line cross join (values('receipt'),('reserve')) m(k) where id=$1`,[b.id]);
  expect((await move(await card())).status).toBe(200);
  const m9=await card();
  expect(m9.nodes).toEqual(['M9']);
  expect(m9.timeline.previous).toBe(4);
});

test('Полный остаток — M3 и далее M9 без закупки. Изменение запаса отменяет старый расчёт',async()=>{
  const stale=await card();
  await receive(2);
  expect((await move(stale,{mixedBuy:choice(stale)})).status).toBe(409);
  const c=await card();
  expect(c.route.mixed).toBeNull();
  expect((await move(c)).status).toBe(200);
  const a=await card();
  expect(a.nodes).toEqual(['M3']);
  expect(a.route.next.nodes).toEqual(['M9']);
  expect((await move(a)).status).toBe(200);
  expect((await card()).nodes).toEqual(['M9']);
});

test('Заказ из снабжения используется на M4 без повторной закупки',async()=>{
  const r=await post('/supplier-orders',{lineId:id,supplierId,offerId:choice(await card()).offerId});
  expect(r.status).toBe(201);
  const order=await r.json() as any;
  const c=await card();
  expect(c.route.mixed.existing).toBe(order.id);
  expect(c.vendors).toBeUndefined();
  expect((await move(c)).status).toBe(200);
  const after=await card();
  expect(after.nodes).toEqual(['M4']);
  expect(after.supplierOrder.id).toBe(order.id);
});
