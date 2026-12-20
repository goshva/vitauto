import { demoCells, demoZone, demoWarehouse, storageZone } from './seed-zones.ts';
import { seedOrderMix } from './seed-order-mix.ts';
import { seedPicking } from './seed-picking.ts';
import { createHash } from 'node:crypto';
import { pool } from '../src/db.ts';
import canon from '../spec/canon/processes.json' with { type: 'json' };
import { PROCESSES } from '../src/domain/process-map.ts';
import { stepAt } from '../src/domain/step-move.ts';
import { customerForOrder, seedMoscowCustomers } from './seed-moscow-customers.ts';
import { partForOrder, seedParts } from './seed-parts.ts';
import { seedInvoices } from './seed-invoices.ts';
import { seedReturns } from './seed-returns.ts';
import { seedMultiOrders } from './seed-multi-orders.ts';
import { seedHappyCsv } from './seed-happy-csv.ts';
import { savePicking } from '../src/picking.ts';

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
  const check=process.argv.includes('--check');
  const today=check ? (await db.query("select current_date::text as today")).rows[0].today : null;
  const parts = await seedParts(db,check ? PROCESSES.flatMap(p=>p.steps.map(s=>p.id+'/'+s.n)) : undefined);
  const supplier = '66666666-6666-6666-6666-666666666604';
  const warehouse = demoWarehouse, cellFor = await demoCells(db);
  const car = await insert('car','car',{name:'Демоавтомобиль FULL',vin:'XTA00000000000001'});
  for (const [kind,value] of Object.entries({brand:'LADA',model:'Vesta',aggregate:'Двигатель',plate:'А001АА77',chassis:'FULL-001',vin:'XTA00000000000001',engine:'21129'})) {
    await insert('car_attribute','car/'+kind,{car_id:car,attr_kind:kind,value_type:'text',value_value:value});
  }
  let count = 0;
  for (const process of PROCESSES) for (const step of process.steps) {
    const key = process.id + '/' + step.n;
    if ((await db.query('select 1 from line where id=$1',[id(key+'/line')])).rowCount) { count++; continue; }
    const part = partForOrder(parts,key);
    const product = part.id;
    const reference = process.id === 'happy';
    const qty = reference ? 1 : 2;
    const cost = reference ? 1164.49 : 800;
    const retail = reference ? 2048 : 1000;
    const multiplier = reference ? 1.15 : 1.2;
    const price = reference ? 2355.20 : 1200;
    const offer = await insert('supplier_offer','offer/'+part.code+'/'+cost,{nomenclature_id:product,supplier_id:supplier,price:cost,delivery_days:2,article:part.article});
    const { customer, inn, name } = customerForOrder(customers, key);
    const contract = await insert('contract','customer-contract/'+inn,{
      code:'ДЕМО-'+inn,name:'Демо-договор · '+name,kind:'customer',counterparty_id:customer,
    });
    const number = `ПОЛН-${process.id}-${String(step.n).padStart(2,'0')}`;
    const date = today ?? `2026-12-${String(step.n).padStart(2,'0')}`;
    const completed = new Set(process.steps.filter(s => s.n <= step.n).flatMap(s => s.nodes));
    const has = (node: string) => completed.has(node);
    const at=(node:string)=>check && step.nodes.includes(node);
    const issue=at('K5');
    const closing=at('M12') && process.steps[step.n]?.nodes.includes('M15');
    const priorShipment = ['return','return_mgr','return_internal'].includes(process.id);
    // Заявки с N1 и M1 тоже дойдут до резерва после подбора на M2.
    const beforeReserve = check && process.steps.some(s=>s.n>step.n && s.nodes.includes('M3'));
    const openingStock = priorShipment || process.id === 'defect' || has('M3') || beforeReserve;
    const hasPurchase = has('M4') || process.id === 'return_mgr';
    const signed = !!closing || has('M15') && (priorShipment || has('M12'));
    const hasLabor = has('G4');
    const orderTotal = price*qty + (hasLabor ? 3000 : 0);
    const order = await insert('customer_order',key+'/order',{number,date,operation:'sale',counterparty_id:customer,
      contract_id:contract,total:orderTotal,status: signed || has('G9') ? 'closed' : step.n === 1 ? 'new' : 'in_work'});
    const shipment = priorShipment || has('M12') ? await insert('shipment',key+'/shipment',{
      number:'ОТ-'+number,date,operation:'shipment',car_id:car,customer_order_id:order,counterparty_id:customer,
      contract_id:contract,warehouse_id:warehouse,total:price*qty,status:signed ? 'closed' : priorShipment || (has('K5') && !issue) ? 'shipped' : 'new',
    }) : null;
    const purchaseQty = reference ? 12 : process.id === 'mixed_order' || process.id === 'car_repair_in' ? 1 : 2;
    const purchase = hasPurchase ? await insert('supplier_order',key+'/purchase',{
      number:'ЗП-'+number,date,operation:'purchase',customer_order_id:order,counterparty_id:supplier,total:cost*purchaseQty,
      status:process.id === 'cancel_supplier' && has('P3') ? 'cancelled' : has('K1') ? 'received' : has('P1') ? 'confirmed' : 'new',
    }) : null;
    const receipt = has('K1') ? await insert('receipt',key+'/receipt',{
      number:'УПД-'+number,date,operation:'receipt',counterparty_id:supplier,warehouse_id:warehouse,posted:true,total:cost*purchaseQty,
    }) : null;
    const work = has('G1') || (at('N1') && process.steps[step.n]?.nodes.includes('G1')) ? await insert('work_order',key+'/work',{
      number:'ЗН-'+number,date,counterparty_id:customer,car_id:car,service_type_id:'22222222-2222-2222-2222-222222222202',
      total:orderTotal,status:has('G9') ? 'closed' : has('G3') ? 'in_work' : 'new',closed_at:has('G9') ? date : null,
    }) : null;
    const batch = openingStock || receipt ? await insert('batch',key+'/batch',{
      code:'П-'+number,name:'Партия '+number,batch_no:number,supplier_id:supplier,
    }) : null;
    const place = batch ? cellFor(demoZone(process.id,step.n,part.name,has('K2'))) : null;
    const cell = place?.cell_id ?? null;
    const identified = has('M2') || priorShipment || process.id === 'defect';
    const keyLine = key+'/line';
    const line = await insert('line',keyLine,{customer_order_id:order,supplier_order_id:purchase,supplier_offer_id:hasPurchase ? offer : null,
      receipt_id:receipt,work_order_id:work,shipment_doc_id:shipment,process_id:process.id,process_step:step.n,
      status:issue?'ready_to_ship':at('M7') && process.id==='delivery_split'?'shipped':stepAt(process.id,step.n)!.status,operation:'sale',nomenclature_id:identified ? product : null,
      customer_id:customer,supplier_id:hasPurchase || at('M13') ? supplier : null,contract_id:contract,batch_id:batch,
      cell_id:cell,zone_id:place?.zone_id ?? null,warehouse_id:warehouse,order_date:date,internal_order_number:number,
      quantity:qty,cost_price:identified ? cost : null,rrc:retail,coefficient:multiplier,sale_price:price,signed_original:signed,
      urgency:'Плановая',territory:'Москва',comment:step.titles.join(' / '),comment2:'Полный пример · '+number});
    await insert('line_fact',keyLine,{client_order_number:number,fact_name:part.name,fact_qty:String(qty),fact_unit:'шт',vehicle_plate:'А001АА77',fact_article:part.article});
    const linked = {customer_order_id:order,customer_id:customer,internal_order_number:number,order_date:date};
    // У закупки свой этап. В возврате поставщику исходная закупка относится к основному маршруту.
    const buyRoute = process.id === 'return_mgr' ? PROCESSES.find(p => p.id === 'happy')! : process;
    const buyNode = at('M7') ? 'M7' : receipt ? 'K1' : has('P2') ? 'P2' : has('P1') ? 'P1' : 'M4';
    const bought = purchase ? await insert('line',key+'/buy',{...linked,operation:'purchase',parent_line_id:line,
      process_id:buyRoute.id,process_step:buyRoute.steps.find(s => s.nodes.includes(buyNode))!.n,
      supplier_order_id:purchase,supplier_offer_id:offer,receipt_id:receipt,supplier_id:supplier,nomenclature_id:product,
      warehouse_id:warehouse,batch_id:batch,cell_id:cell,zone_id:place?.zone_id ?? null,quantity:purchaseQty,cost_price:cost,
      status:at('M7') ? (process.id==='delivery_split'?'shipped':'paid') : receipt ? 'to_stock' : has('P2') ? 'in_transit' : 'ordered'}) : null;
    if (hasLabor) {
      const hour = await insert('unit','labor-hour',{code:'FULL-H',name:'нормо-час'});
      const labor = await insert('nomenclature','labor',{code:'FULL-REPAIR',name:'Установка и проверка детали',kind:'service',unit_id:hour});
      await insert('line',key+'/labor',{...linked,operation:'sale',contract_id:contract,work_order_id:work,
        process_id:process.id,process_step:process.steps.find(s => s.nodes.includes(has('G9') ? 'G9' : 'G1'))!.n,
        nomenclature_id:labor,service_type_id:'22222222-2222-2222-2222-222222222202',executor_id:'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee04',
        status:has('G9') ? 'closed' : 'new',quantity:1.5,norm_hours:1.5,sale_price:2000});
    }
    const move = (event: string,kind: string,quantity: number) => insert('stock_move',key+'/move/'+event,{
      kind,quantity,line_id:event === 'receipt' ? bought : line,work_order_id:kind === 'write_off' ? work : null,nomenclature_id:product,warehouse_id:warehouse,cell_id:cell,batch_id:batch,created_at:date,comment:number,
    });
    const reserveInbound = Math.min(qty,purchaseQty);
    const fromStock = at('M3') || beforeReserve ? qty : process.id === 'mixed_order' || process.id === 'car_repair_in' ? 1 : 2;
    if (openingStock) await move('opening','receipt',fromStock);
    // Излишек закупки остаётся в хранении, даже если заказ уже уехал.
    const extra = receipt && purchaseQty>qty && has('M9') ? purchaseQty-qty : 0;
    if (receipt) await move('receipt','receipt',purchaseQty-extra);
    if (extra) await insert('stock_move',key+'/move/surplus',{
      line_id:bought,nomenclature_id:product,warehouse_id:warehouse,batch_id:batch,
      cell_id:cellFor(storageZone(part.name)).cell_id,kind:'receipt',quantity:extra,created_at:date,comment:number,
    });
    if (priorShipment && !has('N3') && !has('M16')) await move('prior-shipment','expense',qty);
    if (has('M3')) await move('stock-reserve','reserve',fromStock);
    if (has('K2')) await move('inbound-reserve','reserve',reserveInbound);
    if (!priorShipment && ((has('K5') && !issue) || has('G3') || signed)) {
      const reserved = (has('M3') ? fromStock : 0) + (has('K2') ? reserveInbound : 0);
      if (reserved) await move('release','unreserve',reserved);
      await move('dispatch',has('G3') ? 'write_off' : 'expense',qty);
    }
    await insert('line_mark',keyLine,{marked:false});
    if (at('K3') && process.steps[step.n-2]?.nodes.includes('M9'))
      await savePicking(db,line,process.id,step.n-1,'11111111-aaaa-1111-1111-111111111102',false);
    if (at('G4')) await db.query("update work_order set status='closed',closed_at=now() where id=$1",[work]);
    const examples = {
      ...(has('M9') ? {assembly_sent_date:date} : {}),
      ...(purchase ? {supplier_order_date:date,delivery_term:'2 дня',supplier_ship_territory:'Москва'} : {}),
      ...(has('M4') ? {payment_form:'Безналичная',paid_status:has('M7') ? 'Оплачен' : has('P1') ? 'Отправлен' : 'Черновик',
        invoice_number:'СЧ-ЗП-'+number,invoice_date:date} : {}),
      ...(receipt ? {receipt_date:date,upd_date:date,upd_number:'УПД-'+number} : {}),
      extra_flag:'Контрольный образец',
    };
    await db.query('insert into demo_line_examples(line_id,examples) values ($1,$2) on conflict (line_id) do nothing',[line,examples]);
    count++;
  }
  await seedInvoices(db);
  await seedReturns(db,check);
  if (check) {
    await seedHappyCsv(db);
  } else {
    await seedMultiOrders(db);
    await seedPicking(db);
    await seedOrderMix(db);
    await db.query(await Bun.file(new URL('./seed/line-services.sql',import.meta.url)).text());
  }
  await db.query('commit');
  console.log(`Проверочные строки ПОЛН-: ${count}. Процессы: ${PROCESSES.length}.`);
} catch (error) {
  await db.query('rollback');
  throw error;
} finally {
  db.release();
  await pool.end();
}
