import {pool,DATABASE_URL} from '../src/db.ts';
import {request} from '../tests/helpers/request.ts';
import {availableAnalogs,purchaseFacts} from '../src/purchase-facts.ts';
import {seedWaves} from '../db/seed-waves.ts';
import assert from 'node:assert/strict';

const q=async(sql:string,args:unknown[]=[]) => (await pool.query(sql,args)).rows;
const call=async(path:string,role='manager',data?:object,status=200,method='POST')=>{
  const r=await request(path,data?{method,body:JSON.stringify(data),headers:{'content-type':'application/json'}}:{},role);
  const s=await r.text();
  assert.equal(r.status,status,path+' '+s.slice(0,200));
  return JSON.parse(s);
};
const store='storekeeper';
const patch=(id:string,field:string,value:string,status=200)=>call('/lines/'+id,'manager',{field,value},status,'PATCH');
try{
  const url=new URL(DATABASE_URL);
  assert(url.hostname==='127.0.0.1'&&/^\/wavecheck_\d+$/.test(url.pathname));
  assert.equal((await q('select current_database() db'))[0].db,url.pathname.slice(1));
  const rows=await q(`select l.*,o.number from line l join customer_order o on o.id=l.customer_order_id
    where o.number like 'WAVE-%' order by l.quantity desc`);
  const order=(i:number)=>rows.filter(r=>r.number==='WAVE-'+String(i).padStart(2,'0'));
  const line=(i:number)=>order(i)[0];
  const zone=async(code:string)=>(await q('select id from warehouse_zone where code=$1',[code]))[0].id;
  for(const path of ['/supply','/lines','/order-actions?order='+line(11).customer_order_id]){
    const r=await request(path,{headers:{accept:'text/html'}},'manager');
    assert.equal(r.status,200);assert((await r.text()).includes('WAVE-'),path);
  }
  for(const i of [1,18]){
    const part=(await q('select id from nomenclature where code=$1',[line(i).number]))[0].id;
    const item=order(i).find(x=>Number(x.quantity)===2);
    await patch(item.id,'nomenclature_id',part);
  }
  const [retail,cost]=order(2);
  for(const [item,price] of [[retail,2400],[cost,1500]]){
    await patch(item.id,'coefficient','1.5');
    assert.equal(Number((await call('/lines/'+item.id)).salePrice),price);
  }
  await patch(retail.id,'sale_price','1800');
  assert.equal(Number((await call('/lines/'+retail.id)).coefficient),1.8);
  const split=await call('/supply/available','manager',{lineId:line(3).id,zoneId:await zone('SM')});
  assert.equal(split.reservedQty,2);assert.equal(split.backorderIds.length,1);
  await call('/supply/available','manager',{lineId:line(3).id},409);
  assert.equal(Number((await call('/lines/'+split.backorderIds[0])).quantity),3);
  for(const i of [4,5]){
    const item=line(i);
    const offers=(await call('/lines/'+item.id+'/supply-options')).items;
    assert.equal(offers.length,3);
    const o=offers[0];
    const buy={lineId:item.id,supplierId:o.supplierId,offerId:o.id,offerTerms:{price:String(o.price),days:o.deliveryDays}};
    await call('/supplier-orders','manager',{...buy,offerTerms:{...buy.offerTerms,price:'1'}},409);
    await call('/supplier-orders','manager',buy,201);
  }
  assert.equal((await purchaseFacts(line(5).nomenclature_id,5)).length,1);
  assert.equal(Number((await availableAnalogs(line(5).nomenclature_id,5))[0]!.available),4);
  const receive='/receipts/'+line(6).receipt_id+'/post?zoneId='+await zone('BG');
  await call(receive,store,{});await call(receive,store,{},409);
  assert.equal(Number((await call('/lines/'+line(6).id)).receivedQty),4);
  const task=(await q('select id from order_reminder where order_id=$1',[line(7).customer_order_id]))[0];
  await call('/order-actions/done',store,task);
  for(const l of order(7)){
    const c=await call('/ui/lines/'+l.id+'/card',store);
    assert.equal(c.step,12);
    await call('/lines/step',store,{dir:'next',confirmed:true,line:{id:l.id,version:c.version,step:c.step,process:c.process}});
  }
  const ship='/shipments/'+line(8).shipment_doc_id+'/ship?zoneId=';
  await call(ship+await zone('SM'),store,{},409);
  await call(ship+await zone('PACK'),store,{});
  assert.equal(Number((await call('/lines/'+line(8).id)).shippedQty),2);
  const client=await call('/returns',store,{kind:'client',warehouseConfirmed:true,lineIds:[line(9).id],quantity:'1'},201);
  await call('/returns/'+client.id+'/accept',store,{});
  const back=await call('/returns','manager',{kind:'supplier',sourceReturnId:line(10).return_id},201);
  await call('/returns/'+back.id+'/supplier',store,{});
  await call('/returns/'+back.id+'/supplier',store,{},409);
  await call('/returns/'+back.id+'/close','manager',{});
  const item=line(19);
  const direct={kind:'supplier',receiptId:item.receipt_id,lineIds:[item.id],supplierOrderId:item.supplier_order_id,
    lineVersion:item.version,quantity:'2'};
  await call('/returns','manager',{...direct,quantity:'5'},409);
  const doc=await call('/returns','manager',direct,201);
  await call('/returns','manager',direct,409);
  await call('/returns/'+doc.id+'/close','admin',{},409);
  await call('/returns/'+doc.id+'/supplier',store,{});
  await call('/returns/'+doc.id+'/supplier',store,{},409);
  await call('/returns/'+doc.id+'/close','admin',{});
  assert.deepEqual(await q(`select kind,quantity::float qty from stock_move where line_id=$1 order by created_at,id`,[item.id]),
    [{kind:'receipt',qty:4},{kind:'write_off',qty:2}]);
  const invoiceId=(await q("select id from invoice where number='WAVE-11-OUT'"))[0].id;
  const pay={invoiceId,lineId:line(11).id,amount:'2500',requestId:crypto.randomUUID()};
  await call('/order-actions/allocate',store,pay,403);
  await call('/order-actions/allocate','manager',pay,201);
  assert.equal(Number((await call('/lines/'+line(11).id)).customerPaid),4000);
  assert(!('customerPaid' in await call('/lines/'+line(11).id,store)));
  await call('/order-actions/reverse','manager',{id:pay.requestId});
  assert.equal((await call('/lines/transition','manager',{lineId:line(12).id,to:'cancelled'})).processed,1);
  await patch(line(13).id,'comment','Недоступно',403);
  await call('/lines/'+line(13).id,'manager',{},403,'DELETE');
  const held=line(13);
  await call('/stock/moves','manager',{kind:'unreserve',nomenclatureId:held.nomenclature_id,warehouseId:held.warehouse_id,cellId:held.cell_id,lineId:held.id,quantity:'1'},403);
  const completed=await call('/lines/'+line(14).id);
  assert.equal(completed.status,'closed');
  assert.equal(Number(completed.returnedQty),1);
  assert.equal(Number(completed.supplierPaid),5000);
  assert.equal((await call('/supply/available','manager',{lineId:line(15).id,zoneId:await zone('BG')})).reservedQty,3);
  assert.equal(new Set(order(16).map(l=>l.supplier_order_id)).size,2);
  const db=await pool.connect();
  try{await db.query('begin');assert.equal(await seedWaves(db),false);await db.query('commit');}
  finally{db.release();}
  assert.equal(Number((await call('/lines/'+retail.id)).salePrice),1800);
  console.log('WAVE-01 … WAVE-19 · сценарии проверены, повторный запуск сохранил изменения');
}finally{await pool.end();}
