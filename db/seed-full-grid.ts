import { createHash } from 'node:crypto';
import { pool } from '../src/db.ts';
import canon from '../spec/canon/processes.json' with { type: 'json' };
import { PROCESSES } from '../src/domain/process-map.ts';
import { stepAt } from '../src/domain/step-move.ts';
import { customerForOrder, seedMoscowCustomers } from './seed-moscow-customers.ts';
import { partForOrder, seedParts } from './seed-parts.ts';
import { seedInvoices } from './seed-invoices.ts';
import { seedReturns } from './seed-returns.ts';

// Новое пространство идентификаторов. Повторный запуск сохраняет ручные изменения.
const id = (key: string) => createHash('md5').update('vitauto-full-grid-v1/' + key).digest('hex')
  .replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
const db = await pool.connect();
// Имена таблиц и полей задаются только литералами ниже; значения параметризованы.
async function insert(table: string, key: string, data: Record<string, unknown>) {
  const record = { id: id(key), ...data };
  const keys = Object.keys(record);
  await db.query(`insert into ${table} (${keys.join(',')}) values
    (${keys.map((_, i) => '$' + (i + 1)).join(',')}) on conflict (id) do nothing`, Object.values(record));
  return record.id;
}

try {
  await db.query('begin');
  await db.query("select pg_advisory_xact_lock(hashtext('full-grid-v1'))");
  for (const frozen of canon.scenarios) {
    const live = PROCESSES.find(p => p.id === frozen.id);
    if (!live || live.steps.length !== frozen.steps.length) throw Error('Расхождение карты: ' + frozen.id);
    frozen.steps.forEach((s, i) => {
      const nodes = (s.nodes ?? [s.node]).map(n => String(n).replace(/[\[\]]/g, ''));
      if (nodes.join() !== live.steps[i]!.nodes.join()) throw Error(`Узлы различаются: ${live.id}/${i + 1}`);
    });
  }
  const customers = await seedMoscowCustomers(db);
  const parts = await seedParts(db);
  const supplier = '66666666-6666-6666-6666-666666666604';
  const warehouse = '44444444-4444-4444-4444-444444444401', cell = '88888888-8888-8888-8888-888888888802';
  const batch = await insert('batch','batch',{code:'FULL-01',name:'Партия FULL-01',batch_no:'FULL-01',supplier_id:supplier});
  const car = await insert('car','car',{name:'Демоавтомобиль FULL',vin:'XTA00000000000001'});
  for (const [kind,value] of Object.entries({brand:'LADA',model:'Vesta',aggregate:'Двигатель',plate:'А001АА77',chassis:'FULL-001',vin:'XTA00000000000001',engine:'21129'})) {
    await insert('car_attribute','car/'+kind,{car_id:car,attr_kind:kind,value_type:'text',value_value:value});
  }
  let count = 0;
  for (const process of PROCESSES) for (const step of process.steps) {
    const key = process.id + '/' + step.n;
    const part = partForOrder(parts,key);
    const product = part.id;
    const offer = await insert('supplier_offer','offer/'+part.code,{nomenclature_id:product,supplier_id:supplier,price:800,delivery_days:2,article:part.article});
    for (const [kind,quantity] of [['receipt',24],['reserve',3]] as const) {
      await insert('stock_move','move/'+part.code+'/'+kind,{kind,quantity,nomenclature_id:product,warehouse_id:warehouse,cell_id:cell,batch_id:batch,comment:'Демоостаток · '+part.code});
    }
    const { customer, inn, name } = customerForOrder(customers, key);
    const contract = await insert('contract','customer-contract/'+inn,{
      code:'ДЕМО-'+inn,name:'Демо-договор · '+name,kind:'customer',counterparty_id:customer,
    });
    const number = `ПОЛН-${process.id}-${String(step.n).padStart(2,'0')}`;
    const date = `2026-12-${String(step.n).padStart(2,'0')}`;
    const order = await insert('customer_order',key+'/order',{number,date,operation:'sale',counterparty_id:customer,contract_id:contract,total:2400});
    const shipment = await insert('shipment',key+'/shipment',{number:'ОТ-'+number,date,operation:'shipment',car_id:car,customer_order_id:order,counterparty_id:customer,contract_id:contract,warehouse_id:warehouse});
    const purchase = await insert('supplier_order',key+'/purchase',{number:'ЗП-'+number,date,operation:'purchase',customer_order_id:order,counterparty_id:supplier,total:1600});
    const keyLine = key+'/line';
    const line = await insert('line',keyLine,{customer_order_id:order,supplier_order_id:purchase,supplier_offer_id:offer,shipment_doc_id:shipment,
      process_id:process.id,process_step:step.n,status:stepAt(process.id,step.n)!.status,operation:'sale',
      nomenclature_id:product,customer_id:customer,supplier_id:supplier,contract_id:contract,service_type_id:'22222222-2222-2222-2222-222222222201',
      batch_id:batch,cell_id:cell,warehouse_id:warehouse,order_date:date,internal_order_number:number,
      quantity:2,cost_price:800,rrc:1000,coefficient:1.2,sale_price:1200,norm_hours:1.5,signed_original:true,
      urgency:'Плановая',territory:'Москва',comment:step.titles.join(' / '),comment2:'Полный пример · '+number});
    await insert('line_fact',keyLine,{client_order_number:number,fact_name:part.name,fact_qty:'2',fact_unit:'шт',vehicle_plate:'А001АА77',fact_article:part.article});
    const changedPart = await db.query(`update line set nomenclature_id=$2,supplier_offer_id=$3,version=version+1,updated_at=now()
      where id=$1 and nomenclature_id=$4 and supplier_offer_id=$5`,[line,product,offer,id('product'),id('offer')]);
    if (changedPart.rowCount) await db.query(`update line_fact set fact_name=$2,fact_article=$3
      where id=$1 and fact_name='Масляный фильтр по заявке' and fact_article='FULL-OIL-01'`,[line,part.name,part.article]);
    await insert('line_mark',keyLine,{marked:false});
    const examples = {assembly_sent_date:date,payment_form:'Безналичная',paid_status:'Постоплата',
      invoice_number:'СЧ-'+number,invoice_date:date,receipt_date:date,upd_date:date,upd_number:'УПД-'+number,
      supplier_ship_territory:'Москва',supplier_order_date:date,delivery_term:'2 дня',extra_flag:'Контрольный образец'};
    await db.query('insert into demo_line_examples(line_id,examples) values ($1,$2) on conflict (line_id) do nothing',[line,examples]);
    // Однократное обновление прежнего набора с ИП Ивановым. Другие заказы и ручные назначения сохраняются.
    const old = '66666666-6666-6666-6666-666666666601', oldContract = 'ee000000-0000-0000-0000-000000000003';
    const migrated = await db.query(`update customer_order set counterparty_id=$2,contract_id=$3,version=version+1,updated_at=now()
      where id=$1 and counterparty_id=$4 and contract_id=$5`,[order,customer,contract,old,oldContract]);
    if (migrated.rowCount) {
      const updatedLine = await db.query(`update line set customer_id=$2,contract_id=$3,version=version+1,updated_at=now()
        where id=$1 and customer_id=$4 and contract_id=$5`,[line,customer,contract,old,oldContract]);
      const updatedShipment = await db.query(`update shipment set counterparty_id=$2,contract_id=$3,version=version+1,updated_at=now()
        where id=$1 and counterparty_id=$4 and contract_id is null`,[shipment,customer,contract,old]);
      if (!updatedLine.rowCount || !updatedShipment.rowCount) throw Error('Расхождение заказчика в документах '+number);
    }
    count++;
  }
  await seedInvoices(db);
  await seedReturns(db);
  await db.query('commit');
  console.log(`Проверочные строки ПОЛН-: ${count}. Процессы: ${PROCESSES.length}.`);
} catch (error) {
  await db.query('rollback');
  throw error;
} finally {
  db.release();
  await pool.end();
}
