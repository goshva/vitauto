// Завершённый демонстрационный заказ: закупка двух фар, установка одной в автомобиль клиента.
// Предварительные справочники: db:seed (базовые), db:seed:customers и db:seed:parts.
import { createHash } from 'node:crypto';
import { pool } from '../src/db.ts';

const db = await pool.connect();
const number = 'DEMO-LIGHT-01';
const key = (name: string) => createHash('md5').update(number+'/'+name).digest('hex')
  .replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
// Таблицы и имена колонок задаются ниже константами, значения передаются параметрами.
async function add(table: string, name: string, fields: Record<string, unknown>) {
  const record = {id:key(name), ...fields};
  const columns = Object.keys(record);
  await db.query(`insert into ${table} (${columns.join(',')}) values
    (${columns.map((_,i) => '$'+(i+1)).join(',')}) on conflict (id) do nothing`,Object.values(record));
  return record.id;
}

try {
  await db.query('begin');
  await db.query('select pg_advisory_xact_lock(hashtext($1))',[number]);
  const partResult = await db.query("select id,name,article from nomenclature where code='881030' and deleted_at is null");
  const customerResult = await db.query("select id from counterparty where inn='7728254300' and is_customer and not inactive and deleted_at is null");
  if (partResult.rowCount !== 1 || customerResult.rowCount !== 1) throw Error('Проверьте справочники: требуется деталь 881030 и заказчик с ИНН 7728254300.');
  const part = partResult.rows[0]!, customer = customerResult.rows[0]!.id;
  const organization = '55555555-5555-5555-5555-555555555501', supplier = '66666666-6666-6666-6666-666666666604';
  const warehouse = '44444444-4444-4444-4444-444444444401', cell = '88888888-8888-8888-8888-888888888802';
  const manager = '11111111-aaaa-1111-1111-111111111102', keeper = '11111111-aaaa-1111-1111-111111111103';
  const executor = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee04', repair = '22222222-2222-2222-2222-222222222202';
  const supplierContract = 'ee000000-0000-0000-0000-000000000004';
  const contract = await add('contract','contract',{code:'Д-'+number,name:'Демо-договор на ремонт · '+number,kind:'customer',counterparty_id:customer,organization_id:organization});
  const car = await add('car','car',{code:number,name:'КАМАЗ-5490 · демонстрационный автомобиль'});
  const hours = await add('unit','hour',{code:'DEMO-НЧ',name:'нормо-час'});
  const labor = await add('nomenclature','labor',{code:'РАБ-'+number,name:'Замена и проверка правой противотуманной фары',kind:'service',unit_id:hours});
  const saleHead = {counterparty_id:customer,organization_id:organization,author_id:manager};
  const order = await add('customer_order','order',{...saleHead,number,date:'2026-12-09',operation:'sale',contract_id:contract,client_order_number:number,total:8500});
  const work = await add('work_order','work',{...saleHead,number:'ЗН-'+number,date:'2026-12-09',closed_at:'2026-12-11T16:00:00+03:00',
    status:'closed',service_type_id:repair,car_id:car,total:8500,comment:'Не работает правая противотуманная фара. Требуется замена.'});
  const buyHead = {counterparty_id:supplier,organization_id:organization,contract_id:supplierContract,total:8000};
  const offer = await add('supplier_offer','offer',{supplier_id:supplier,nomenclature_id:part.id,article:part.article,price:4000,delivery_days:1,actual_from:'2026-12-09'});
  const purchase = await add('supplier_order','purchase',{...buyHead,number:'ЗП-'+number,date:'2026-12-09',receipt_date:'2026-12-10',operation:'purchase',customer_order_id:order,status:'received',author_id:manager});
  const receipt = await add('receipt','receipt',{...buyHead,number:'УПД-'+number,date:'2026-12-10',operation:'receipt',warehouse_id:warehouse,posted:true,author_id:keeper});
  const batch = await add('batch','batch',{code:'П-'+number,name:'Партия фар · '+number,batch_no:number,supplier_id:supplier});
  const shipment = await add('shipment','shipment',{...saleHead,number:'ОТ-'+number,date:'2026-12-11',operation:'shipment',contract_id:contract,
    warehouse_id:warehouse,customer_order_id:order,status:'shipped',car_id:car,total:5500});
  const common = {process_id:'car_repair_in',customer_order_id:order,customer_id:customer,internal_order_number:number,author_id:manager};
  const stock = {nomenclature_id:part.id,batch_id:batch,warehouse_id:warehouse,cell_id:cell};
  const origin = {supplier_order_id:purchase,supplier_offer_id:offer,receipt_id:receipt,supplier_id:supplier};
  const sold = await add('line','sold',{...common,...stock,...origin,operation:'sale',contract_id:contract,order_date:'2026-12-11',
    work_order_id:work,shipment_doc_id:shipment,status:'closed',process_step:17,quantity:1,cost_price:4000,sale_price:5500,comment:'Установлена правая фара из поступившей партии.'});
  const bought = await add('line','bought',{...common,...stock,...origin,operation:'purchase',contract_id:supplierContract,order_date:'2026-12-09',
    parent_line_id:sold,process_step:9,status:'to_stock',quantity:2,cost_price:4000,comment:'Поступило две фары: одна под ремонт, одна в остаток.'});
  await add('line','service',{...common,operation:'sale',contract_id:contract,order_date:'2026-12-11',work_order_id:work,
    service_type_id:repair,executor_id:executor,process_step:17,status:'closed',nomenclature_id:labor,norm_hours:1.5,quantity:1.5,sale_price:2000,comment:'Замена и проверка света.'});
  for (const [name,qty,unit,article,title] of [
    ['bought','2','шт',part.article,part.name],['sold','1','шт',part.article,part.name],
    ['service','1.5','нормо-час',null,'Замена и проверка правой противотуманной фары'],
  ] as const) {
    await add('line_fact',name,{client_order_number:number,fact_qty:qty,fact_unit:unit,fact_article:article,fact_name:title});
    await add('line_mark',name,{marked:false});
  }
  await add('stock_move','in',{...stock,line_id:bought,kind:'receipt',quantity:2,created_at:'2026-12-10T10:00:00+03:00',author_id:keeper});
  await add('stock_move','out',{...stock,line_id:sold,work_order_id:work,kind:'expense',quantity:1,created_at:'2026-12-11T15:00:00+03:00',author_id:keeper});
  await db.query('commit');
  console.log(`${number}: закупка, продажа, работа. Заказ-наряд: ${work}`);
} catch (error) {
  await db.query('rollback');
  throw error;
} finally {
  db.release();
  await pool.end();
}
