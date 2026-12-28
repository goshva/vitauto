import assert from 'node:assert/strict';
import {pool} from '../../src/db.ts';
import {request} from './request.ts';

const vendor='66666666-6666-6666-6666-666666666604';
const post=async(path:string,data:object,role='admin',version?:number)=>{
  const response=await request(path,{method:'POST',headers:{'content-type':'application/json',
    ...(version?{'if-match':String(version)}:{})},body:JSON.stringify(data)},role);
  const result=await response.json() as any;
  assert(response.ok,path+' '+response.status+' '+result.message);
  return result;
};

// Подготовка документов для сквозного прогона. Этап и состояние строки меняет только приложение.
export async function prepareChain(ids:string[],node:string){
  const read=async(id:string)=>(await pool.query('select * from line where id=$1',[id])).rows[0];
  const first=await read(ids[0]!);
  if(first.process_id==='return' && node==='N3'){
    // В ранних демоданных нет состава возврата и исходной закупки.
    const {rows:[purchase]}=await pool.query(`insert into supplier_order(number,status,operation,counterparty_id,customer_order_id)
      values ($1,'received','purchase',$2,$3) returning id`,['TEST-'+first.id,vendor,first.customer_order_id]);
    await pool.query('update line set supplier_id=$2,supplier_order_id=$3 where id=any($1)',[ids,vendor,purchase.id]);
    await pool.query(`insert into return_item(return_id,line_id,quantity,prior_status)
      select return_id,id,quantity,'shipped' from line where id=any($1) on conflict do nothing`,[ids]);
  }
  if(first.process_id==='return_mgr' && node==='M16'){
    // Исходный документ демосценария не содержит состава. Готовим клиентскую сторону.
    await pool.query("update return_order set kind='client',operation='sale',counterparty_id=$2 where id=$1",[first.return_id,first.customer_id]);
    await pool.query(`insert into return_item(return_id,line_id,quantity,prior_status)
      select return_id,id,quantity,'shipped' from line where id=any($1) on conflict do nothing`,[ids]);
    await post('/returns/'+first.return_id+'/accept',{},'storekeeper');
  }
  if(first.process_id==='return_mgr' && node==='P3')
    await post('/returns/'+first.return_id+'/close',{});
  if(node==='G4'){
    const path='/work-orders/'+first.work_order_id+'/transition';
    try{await post(path,{to:'closed'},'mechanic')}
    catch(e){
      if(!String(e).includes('Резерв строки держит другой пользователь')) throw e;
      console.log(first.process_id,'reserve_owner: mechanic → admin');
      await post(path,{to:'closed'},'admin');
    }
  }
  if(node==='K6' && first.return_id){
    const {rows:[doc]}=await pool.query('select kind,status from return_order where id=$1',[first.return_id]);
    if(doc.status==='new' && doc.kind!=='supplier') await post('/returns/'+first.return_id+'/accept',{},'storekeeper');
    if(first.process_id==='return_mgr' || doc.kind==='supplier' || (first.process_id==='return' && first.process_step===5))
      await post('/returns/'+first.return_id+'/supplier',{},'storekeeper');
  }
  if(node==='M16' && !first.return_id && first.process_id==='cancel_supplier')
    for(const order of new Set((await pool.query('select supplier_order_id from line where id=any($1)',[ids])).rows.map(l=>l.supplier_order_id)))
      await post('/supplier-orders/'+order+'/cancel',{});
  if(node==='M2'){
    const [item]=(await pool.query(`select n.id from line_fact f join nomenclature n on n.article=f.fact_article
      where f.id=$1 and not n.inactive and n.deleted_at is null order by n.id limit 1`,[ids[0]])).rows;
    assert(item,'Не найдена деталь по артикулу заявки');
    await pool.query(`update line set nomenclature_id=$2,cost_price=800,supplier_id=$3 where id=any($1)`,[ids,item.id,vendor]);
  }
  for(const id of ids){
    const path='/ui/lines/'+id;
    const {rows:[task]}=await pool.query('select id,seen_at from zone_task where line_id=$1 and done_at is null',[id]);
    if(task)for(const action of task.seen_at?['done']:['seen','done']){
      await post(path+'/transfer',{taskId:task.id,action,version:(await read(id)).version,confirmed:true},'storekeeper');
    }
    const l=await read(id);
    if(node==='M7' && first.process_id==='delivery_split')
      await post('/lines/transition',{to:'shipped',lineId:id});
    if(node==='M4' && !l.supplier_order_id){
      await post('/supplier-orders',{lineId:id,supplierId:vendor,organizationId:'55555555-5555-5555-5555-555555555501'});
    }
    if(node==='P1' && l.supplier_order_id){
      await post('/supplier-orders/'+l.supplier_order_id+'/confirm',{});
      const bill=await post('/invoices',{supplierOrderId:l.supplier_order_id,counterpartyId:vendor,amount:String(Number(l.quantity)*800)});
      await pool.query("update invoice set status='paid',paid_at=now() where id=$1",[bill.id]);
    }
    if(node==='K1' && !l.receipt_id){
      await pool.query('update line_mark set marked=(id=$1)',[id]);
      const receipt=await post('/receipts',{},'storekeeper');
      await post('/receipts/'+receipt.id+'/post',{},'storekeeper');
    }
    if(node==='M12' && !l.shipment_doc_id){
      const linked=await read(ids[0]!);
      const {rows:[doc]}=await pool.query('select id,number,version from shipment where id=$1',[linked.shipment_doc_id]);
      await post(path+'/shipment',{confirmed:true,number:doc?.number??(l.process_id==='delivery_split'?'TEST-'+l.id.slice(0,8):''),date:new Date().toISOString().slice(0,10),
        shipmentId:doc?.id,shipmentVersion:doc?.version},'admin',l.version);
    }
  }
  if(first.process_id==='return_mgr' && node==='M16'){
    await post('/returns',{kind:'supplier',sourceReturnId:first.return_id,supplierOrderId:first.supplier_order_id});
  }
  if(node==='M12' && ['delivery_split','return_internal'].includes(first.process_id)){
    const shipment=(await read(ids[0]!)).shipment_doc_id;
    const {rows:[doc]}=await pool.query('select status from shipment where id=$1',[shipment]);
    if(doc.status==='new') await post('/shipments/'+shipment+'/ship',{},'storekeeper');
    await pool.query('update line set signed_original=true where id=any($1)',[ids]);
    await post('/shipments/'+shipment+'/close',{});
  }
  assert.equal((await read(ids[0]!)).customer_order_id,first.customer_order_id);
}

