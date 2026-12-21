import type { PoolClient } from 'pg';
import { pool } from '../src/db.ts';
import { addMove } from '../src/stock-moves.ts';
import { savePicking } from '../src/picking.ts';
import { verifyWaves,verifyDirectReturnSeed } from './verify-waves.ts';

const names = [
  'Фильтр топливный', 'Колодки передние', 'Подшипник ступицы', 'Свеча зажигания',
  'Ремень генератора', 'Датчик давления', 'Фильтр воздушный', 'Насос водяной',
  'Стойка стабилизатора', 'Наконечник рулевой', 'Прокладка крышки', 'Пыльник ШРУС',
  'Термостат', 'Ролик натяжной', 'Сайлентблок', 'Амортизатор', 'Ремень генератора',
  'Датчик температуры', 'Фильтр салона', 'Диск тормозной', 'Лампа H7', 'Клипса крепления', 'Опора двигателя',
];
const notes = ['Сопоставить две строки','Проверить цену и наценку','Распределить остаток',
  'Закупить дефицит','Сравнить предложения и аналог','Провести приёмку','Собрать комплект',
  'Отгрузить из PACK','Вернуть часть от клиента','Оформить возврат поставщику',
  'Распределить оплату','Отказ по одной строке','Проверить права другого автора',
  'Сверить завершённый цикл','Выбрать зону резерва','Сравнить две поставки',
  'История закупки для WAVE-05','Сопоставить срочную заявку','Вернуть поставщику до отгрузки клиенту'];
// WAVE-19-A уже принадлежит фильтру салона в заказе WAVE-02.
const partCode=(k:number)=>k===23?'WAVE-19-D':tag(k);
const tag=(i:number)=>'WAVE-'+String(i).padStart(2,'0');

export async function seedWaves(db:PoolClient) {
  const one=async(sql:string,args:unknown[]=[])=>{
    const r=await db.query(sql,args);
    if(r.rows.length!==1)throw Error('Проверьте справочники и сценарий '+sql.slice(0,65));
    return r.rows[0];
  };
  // Имена таблиц и колонок заданы в коде. Все значения параметризованы.
  const insert=async(table:string,data:Record<string,unknown>,key='id'):Promise<string>=>{
    const cols=Object.keys(data);
    const sql='insert into '+table+' ('+cols.join(',')+') values ('+cols.map((_,i)=>'$'+(i+1)).join(',')+') returning '+key;
    return (await one(sql,Object.values(data)))[key];
  };
  await db.query("select pg_advisory_xact_lock(hashtext('vitauto-wave-seed-v1'))");
  const existing=await db.query("select number,id from customer_order where number like 'WAVE-%'");
  const count=existing.rows.length;
  const upgrade=count===18;
  if(count){
    if((!upgrade && count!==notes.length) || !Array.from({length:count},(_,i)=>i+1).every(i=>
      existing.rows.some(x=>x.number===tag(i) && x.id===orderId(i))))
      throw Error('Конфликт номеров WAVE или неполный набор. Изменения отменены.');
    if(!upgrade)return false;
  }
  const user=async(role:string,login:string)=>(await one('select id from app_user where role=$1 and login=$2 and active and deleted_at is null',[role,login])).id;
  const manager=await user('manager','manager'), keeper=await user('storekeeper','store'), admin=await user('admin','admin');
  const unit=(await one("select id from unit where code='шт'")).id;
  const zones=['REC','SM','BG','UNK','REP','PACK'];
  const cells:Record<string,{id:string,zone_id:string,warehouse_id:string}>={};
  for(const z of zones) cells[z]=await one(`select c.id,c.zone_id,c.warehouse_id from storage_cell c
    join warehouse_zone z on z.id=c.zone_id join warehouse w on w.id=c.warehouse_id
    where z.code=$1 and z.predefined and not z.inactive and not c.inactive and not c.blocked and not w.inactive
      and z.deleted_at is null and c.deleted_at is null and w.deleted_at is null
      and c.warehouse_id='44444444-4444-4444-4444-444444444401' order by c.code limit 1`,[z]);
  const wh=cells.SM!.warehouse_id;
  const parties:string[]=[];
  for(const [i,name] of ['Автопарк Север','Гараж Восток','Альфа Деталь','Бета Снаб','Вектор Авто'].entries()){
    const code='WAVE-C'+i;
    if(upgrade){
      if(i===1||i===2)parties[i]=(await one(`select id from counterparty where code=$1 and deleted_at is null
        and (case when $2::boolean then is_customer else is_supplier end)`,[code,i===1])).id;
    }else parties[i]=await insert('counterparty',{code,name:name+' · WAVE',is_customer:i<2,is_supplier:i>=2});
  }
  const parts:Record<number,string>={};
  for(const [i,name] of names.entries()){
    if(i===16 || (upgrade && i!==22))continue;
    const k=i+1;
    parts[k]=await insert('nomenclature',{name:name+' · '+partCode(k),article:partCode(k)+'-A',code:partCode(k),unit_id:unit,kind:'good',price:k===19?null:1600});
  }
  const variants:Record<string,string>={};
  if(!upgrade){
    const analog=await insert('nomenclature',{name:'Ремень генератора · аналог WAVE',article:'WAVE-05-B',code:'WAVE-05B',unit_id:unit,kind:'good',analog_id:parts[5],price:1500});
    await addMove(db,{kind:'receipt',nomenclatureId:analog,warehouseId:wh,cellId:cells.SM!.id,authorId:keeper,quantity:4,comment:'WAVE-05 · аналог'});
    for(const k of [3,4,5,6,9,10,14,16])for(const [v,price] of [1000,1100,950].entries())
      variants[k+'/'+v]=await insert('supplier_offer',{nomenclature_id:parts[k],supplier_id:parties[v+2],price,delivery_days:[3,1,7][v],article:tag(k)+'-A'});
  }
  for(let i=count+1;i<=notes.length;i++){
    const number=tag(i),owner=i===13?admin:manager,customer=parties[i%2];
    const oid=await insert('customer_order',{id:orderId(i),number,client_order_number:number,author_id:owner,
      counterparty_id:customer,operation:'sale',status:[14,17].includes(i)?'closed':'in_work',date:new Date()});
    const line=async(k:number,qty:number,status='new',zone?:string,more:Record<string,unknown>={})=>{
      const unmatched=i===1||i===18;
      const id=await insert('line',{operation:'sale',status,customer_order_id:oid,customer_id:customer,
        author_id:owner,internal_order_number:number,order_date:new Date(),quantity:qty,warehouse_id:wh,
        cell_id:zone?cells[zone]!.id:null,zone_id:zone?cells[zone]!.zone_id:null,
        nomenclature_id:unmatched?null:parts[k],sale_price:unmatched?null:k===19?1250:2000,
        cost_price:unmatched?null:1000,rrc:unmatched||k===19?null:1600,coefficient:unmatched?null:1.25,
        comment:notes[i-1],extra_flag:i===2,urgency:[1,18].includes(i)?'Срочно':null,territory:'Демо WAVE',...more});
      await insert('line_fact',{id,client_order_number:number,fact_name:names[k-1],fact_article:partCode(k)+'-A',
        fact_qty:String(qty),fact_unit:'шт',vehicle_plate:'А'+(100+i)+'ВС77'});
      await insert('line_mark',{id,marked:false});
      return id;
    };
    const move=(id:string|null,k:number,zone:string,kind:Parameters<typeof addMove>[1]['kind'],quantity:number)=>
      addMove(db,{kind,nomenclatureId:parts[k]!,warehouseId:wh,cellId:cells[zone]!.id,lineId:id,
        quantity,authorId:kind==='reserve'?owner:keeper,comment:number+' · учебный пример'});
    const invoice=async(amount:number,so?:string)=>insert('invoice',{number:number+(so?'-IN':'-OUT'),
      kind:so?'incoming':'outgoing',amount,paid_at:new Date(),status:'paid',author_id:owner,
      customer_order_id:so?null:oid,supplier_order_id:so,counterparty_id:so?parties[2]:customer});
    const allocate=(invoice_id:string,line_id:string,amount:number)=>insert('invoice_allocation',
      {id:crypto.randomUUID(),invoice_id,line_id,amount,author_id:owner});
    const ship=(qty:number,posted:boolean)=>insert('shipment',{number:number+'-S',operation:'sale',customer_order_id:oid,
      counterparty_id:customer,author_id:keeper,warehouse_id:wh,zone_id:cells.PACK!.zone_id,
      status:[14,17].includes(i)?'closed':posted?'shipped':'new',total:qty*2000});
    if(i===1||i===18){
      await line(i,2,'new',undefined,{process_id:'happy',process_step:3});
      if(i===1)await line(22,10,'new',undefined,{process_id:'happy',process_step:3});
    }
    if(i===2){await line(2,2);await line(19,1);}
    if(i===3){await line(3,5);await move(null,3,'SM','receipt',2);}
    if(i===4||i===13){
      const id=await line(i,2,'reserve','SM');
      await move(id,i,'SM','receipt',2);await move(id,i,'SM','reserve',2);
      if(i===4)await line(i,3,'new',undefined,{parent_line_id:id,to_order:true});
    }
    if(i===5)await line(5,3);
    if(i===7){
      for(const k of [7,21]){
        const id=await line(k,2,'assembly','PACK',{process_id:'happy',process_step:12});
        await move(id,k,'PACK','receipt',2);await move(id,k,'PACK','reserve',2);
        await savePicking(db,id,'happy',11,manager,false);
      }
      await insert('order_reminder',{order_id:oid,author_id:manager,assignee_id:keeper,
        title:number+' · проверить комплект из двух позиций',due_at:new Date(Date.now()-60000)});
    }
    if(i===8){
      const id=await line(i,2,'ready_to_ship','PACK',{shipment_doc_id:await ship(2,false)});
      await move(id,i,'PACK','receipt',2);
    }
    if(i===11){
      const first=await line(i,2),second=await line(20,1),bill=await invoice(6000);
      await allocate(bill,first,1500);await allocate(bill,second,2000);
    }
    if(i===12){await line(i,2);await line(22,1,'cancelled',undefined,{comment:'Отказ клиента · позиция сохранена'});}
    if(i===15){
      await line(i,9);
      for(const [index,z] of zones.entries())await move(null,i,z,'receipt',index+1);
    }
    if([6,9,10,14,16,17,19].includes(i)){
      for(const v of i===16?[0,1]:[0]){
        const k=i===19?23:i===17?5:i, qty=i===16?2+v:i===6||i===19?4:i===17?2:5;
        const zone=i===19?'BG':'PACK';
        const cost=v?1100:1000, supplier=parties[2+v],posted=i!==6&&i!==16;
        const so=await insert('supplier_order',{operation:'purchase',status:posted?'received':'confirmed',
          customer_order_id:oid,author_id:owner,number:number+'-P'+(v+1),total:cost*qty,
          counterparty_id:supplier,receipt_date:new Date(Date.now()+(posted?0:v?1:3)*86400000)});
        const rc=i===16?null:await insert('receipt',{number:number+'-R',operation:'purchase',posted,
          warehouse_id:wh,zone_id:posted?cells[zone]!.zone_id:null,counterparty_id:supplier,total:qty*cost,author_id:keeper});
        const shipment=posted&&i!==19?await ship(qty,true):null;
        const status=!posted?'ordered':i===10||i===19?'to_stock':[14,17].includes(i)?'closed':'shipped';
        const id=await line(k,qty,status,posted?zone:undefined,{supplier_order_id:so,supplier_id:supplier,
          supplier_offer_id:variants[k+'/'+v],receipt_id:rc,shipment_doc_id:shipment,cost_price:cost});
        if(!posted)continue;
        await move(id,k,zone,'receipt',qty);
        if(i===19)continue;
        await move(id,k,zone,'expense',qty);
        if(i===10||i===14){
          const common={warehouse_id:wh,shipment_id:shipment,author_id:keeper};
          const ret=await insert('return_order',{...common,number:number+'-C',operation:'sale',kind:'client',
            status:i===14?'closed':'accepted',counterparty_id:customer,total:2000});
          await insert('return_item',{return_id:ret,line_id:id,quantity:1,prior_status:'shipped'},'line_id');
          await db.query('update line set return_id=$1 where id=$2',[ret,id]);
          await move(id,k,'PACK','return',1);
          if(i===14){
            const back=await insert('return_order',{...common,number:number+'-V',operation:'purchase',kind:'supplier',
              status:'closed',source_return_id:ret,counterparty_id:supplier,total:cost});
            await insert('return_item',{return_id:back,line_id:id,quantity:1,prior_status:'to_stock',supplier_id:supplier,
              supplier_order_id:so,issued_by:keeper,issued_at:new Date()},'line_id');
            await addMove(db,{kind:'write_off',quantity:1,nomenclatureId:parts[k]!,warehouseId:wh,cellId:cells.PACK!.id,
              authorId:keeper,lineId:id,comment:'Возврат поставщику '+back});
            await allocate(await invoice(qty*2000),id,qty*2000);
            await allocate(await invoice(qty*cost,so),id,qty*cost);
          }
        }
      }
    }
    await db.query(`update customer_order set total=(select sum(quantity*sale_price) from line
      where customer_order_id=$1 and status<>'cancelled') where id=$1`,[oid]);
  }
  if(upgrade)await verifyDirectReturnSeed(db);
  else await verifyWaves(db);
  return true;
}

function orderId(i:number){return 'acced000-0000-4000-8000-'+String(i).padStart(12,'0');}

if(import.meta.main){
  const db=await pool.connect();
  try{
    await db.query('begin');
    await db.query("set local lock_timeout='5s'");
    const created=await seedWaves(db);
    await db.query('commit');
    console.log(created?'Набор WAVE-01 … WAVE-19 дополнен':'Заказы WAVE уже существуют. Изменений нет.');
  }catch(e){await db.query('rollback');throw e;}
  finally{db.release();await pool.end();}
}
