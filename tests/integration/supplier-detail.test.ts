import {beforeEach,expect,test} from 'bun:test';
import {request} from '../helpers/request.ts';
import {resetTo,seedRefs} from '../../db/seed.ts';
import {pool} from '../../src/db.ts';
import {supplierDetail} from '../../src/supplier-order-detail.ts';

const lineId='b0000000-0000-0000-0000-000000000001';
const supplierId='66666666-6666-6666-6666-666666666604';
const post=(path:string,data:object,version=1)=>request(path,{method:'POST',
  headers:{'content-type':'application/json','if-match':String(version)},body:JSON.stringify(data)},'manager');
let id:string;
const html=async(role='manager')=>{
  const res=await request('/documents/supplier-orders/'+id,{},role);
  expect(res.status).toBe(200);
  return res.text();
};
beforeEach(async()=>{
  await seedRefs();
  await resetTo('happy');
  await pool.query("update customer_order set author_id='11111111-aaaa-1111-1111-111111111102' where number='TEST-HAPPY-001'");
  const res=await post('/supplier-orders',{lineId,supplierId});
  expect(res.status).toBe(201);
  id=(await res.json() as any).id;
});

test('Карточка поставщика, сумма по строкам, счёт и доступ к закупочным ценам',async()=>{
  const list=await (await request('/documents/supplier-orders',{},'manager')).text();
  expect(list).toContain('href="/documents/supplier-orders/'+id+'"');
  const page=await html();
  const path='/documents/supplier-orders/'+id+'/print';
  expect(list).toContain(path);
  expect(page).toContain(path);
  const print=await (await request(path,{},'storekeeper')).text();
  expect(print).toContain('FLT-OIL-001');
  expect(print).not.toContain('Цена, ₽');
  expect(print).not.toContain('Итого, ₽');
  expect(await (await request(path,{},'manager')).text()).toContain('Цена, ₽');
  for(const s of ['FLT-OIL-001','320,00','ВТ-HAPPY-1','АвтооптТорг','Реквизиты поставщика','Заказ создан','Подтвердить заказ','Отменить заказ'])
    expect(page.includes(s),s).toBe(true);
  const invoice=await post('/invoices',{supplierOrderId:id,counterpartyId:supplierId,amount:'320'});
  expect(invoice.status).toBe(201);
  const bill=await invoice.json() as any;
  await pool.query("update invoice set status='paid',paid_at=now() where id=$1",[bill.id]);
  const updated=await html();
  expect(updated.includes('invoice-'+bill.id)).toBe(true);
  expect(updated.includes('Оплачен')).toBe(true);
  const warehouse=await html('storekeeper');
  expect(warehouse.includes('FLT-OIL-001')).toBe(true);
  expect(/320,00|data-po-action|invoice-/.test(warehouse)).toBe(false);
});

test('Подтверждение и отмена записываются один раз, старую версию отклоняем',async()=>{
  const path='/supplier-orders/'+id;
  expect((await post(path+'/confirm',{})).status).toBe(200);
  expect((await post(path+'/cancel',{})).status).toBe(409);
  expect((await html()).includes('Черновик → Подтверждён')).toBe(true);
  expect((await post(path+'/cancel',{},2)).status).toBe(200);
  const page=await html();
  expect(page.includes('Подтверждён → Отменён')).toBe(true);
  expect(page.includes('data-po-action')).toBe(false);
});

const billing=(action:string,version:number,fields:Record<string,string|File>={},role='manager')=>{
  const body=new FormData();
  for(const [key,value] of Object.entries({action,confirmed:'true',...fields})) body.set(key,value);
  return request('/ui/supplier-orders/'+id+'/billing',{method:'POST',headers:{'if-match':String(version)},body},role);
};
const stage=async()=> (await pool.query('select process_step,status from line where id=$1',[lineId])).rows[0];
const invoiceData={number:'ВХ-501',amount:'640,50',date:'2026-12-13',due:'2026-12-18'};
const prepare=async()=>{
  await pool.query("update line set process_id='cancel_supplier',process_step=5,status='ordered' where id=$1",[lineId]);
  expect((await post('/supplier-orders/'+id+'/confirm',{})).status).toBe(200);
};

test('Первый счёт охватывает весь заказ и не дублирует родительскую продажу',async()=>{
  await prepare();
  await pool.query('update line set quantity=2,cost_price=100 where id=$1',[lineId]);
  const child=crypto.randomUUID(),other=crypto.randomUUID(),part=crypto.randomUUID();
  await pool.query("insert into nomenclature(id,name,kind) values($1,'Тестовый товар','good')",[part]);
  await pool.query(`insert into line(id,operation,parent_line_id,supplier_order_id,nomenclature_id,quantity,cost_price,status,supplier_id)
    values ($1,'purchase',$2,$3,$4,2,100,'ordered',$5),($6,'sale',null,$3,$4,1.5,null,'ordered',$5)`,
    [child,lineId,id,part,supplierId,other]);
  await pool.query(`insert into supplier_offer(nomenclature_id,supplier_id,price,delivery_days)
    values($1,$2,10.01,1),($1,'66666666-6666-6666-6666-666666666603',1,1)`,[part,supplierId]);
  const page=await html();
  expect(page).toContain('data-full-order checked');
  expect(page).toContain('value="215.02" readonly');
  expect(page).toContain('Предложение поставщика');
  expect(page).not.toContain('data-bill-item="'+lineId+'"');
  const items=(await supplierDetail(id))!.items.map(i=>({id:i.id,version:i.version,price:i.cost_price}));
  expect(items.length).toBe(2);
  const save=(rows:typeof items,amount='215.02')=>billing('add',2,{...invoiceData,amount,items:JSON.stringify(rows)});
  expect((await save(items.slice(1))).status).toBe(409);
  expect((await save(items,'200')).status).toBe(409);
  expect((await save(items.map(i=>({...i,version:i.version+1})))).status).toBe(409);
  expect((await pool.query('select cost_price from line where id=$1',[other])).rows[0].cost_price).toBeNull();
  expect((await save(items)).status).toBe(200);
  expect((await pool.query('select cost_price from line where id=$1',[other])).rows[0].cost_price).toBe('10.01');
  expect((await supplierDetail(id))!.bills[0]!.amount).toBe('215.02');
  expect(await html()).not.toContain('data-full-order checked');
});

test('Подсказка цены из прошлого заказа этого поставщика не изменяет строку до сохранения',async()=>{
  await prepare();
  const part=crypto.randomUUID(),prior=crypto.randomUUID();
  await pool.query("insert into nomenclature(id,name,kind,price) values($1,'Деталь','good',500)",[part]);
  await pool.query('update line set nomenclature_id=$2,cost_price=null,supplier_offer_id=null where id=$1',[lineId,part]);
  expect((await supplierDetail(id))!.items[0]!.cost_price).toBeNull();
  await pool.query(`insert into supplier_order(id,number,status,operation,counterparty_id,date)
    values($1,'ЗП-ДЕМО-ТЕСТ','received','purchase',$2,now()-interval '1 day')`,[prior,supplierId]);
  await pool.query(`insert into line(operation,supplier_order_id,nomenclature_id,quantity,cost_price,status,supplier_id)
    values('purchase',$1,$2,3,125.50,'to_stock',$3)`,[prior,part,supplierId]);
  const page=await html();
  expect(page).toContain('По заказу ЗП-ДЕМО-ТЕСТ');
  expect(page).toContain('data-demo-prices');
  expect((await supplierDetail(id))!.items[0]!.cost_price).toBe('125.50');
  expect((await pool.query('select cost_price from line where id=$1',[lineId])).rows[0].cost_price).toBeNull();
});

test('Ссылка из P1 раскрывает добавление счёта только для доступных ролей',async()=>{
  await prepare();
  const url='/documents/supplier-orders/'+id+'?addInvoice=1#billing';
  for (const role of ['manager','admin']) {
    const page=await (await request(url,{},role)).text();
    expect(page).toContain('id="billing"');
    expect(page).toContain('id="bill-add-dialog" data-auto-open');
  }
  expect(await html()).not.toContain('data-auto-open');
  expect(await (await request(url,{},'storekeeper')).text()).not.toContain('class="bill-form"');
});

test('Из карточки P1 на M7 переходят продажа и закупка с уже переданным счётом',async()=>{
  await prepare();
  const read=async(role='manager')=>(await (await request('/ui/lines/'+lineId+'/card',{},role)).json() as any);
  expect((await read()).supplierOrder.preview.snapshot).toBeNull();
  expect((await billing('add',2,invoiceData)).status).toBe(200);
  await pool.query("update invoice set status='sent' where supplier_order_id=$1",[id]);
  expect((await read('storekeeper')).supplierOrder).toBeNull();
  const old=(await read()).supplierOrder;
  expect(old.preview.bills[0].status).toBe('sent');
  const send=(order:any)=>request('/ui/supplier-orders/'+order.id+'/billing',{
    method:'POST',headers:{'if-match':String(order.version)},
    body:new URLSearchParams({action:'send',confirmed:'true',snapshot:order.preview.snapshot}),
  },'manager');
  await pool.query(`insert into line(operation,process_id,process_step,status,supplier_order_id,parent_line_id,quantity)
    values('purchase','cancel_supplier',5,'ordered',$1,$2,1)`,[id,lineId]);
  expect((await send(old)).status).toBe(409);
  expect((await stage()).process_step).toBe(5);
  const order=(await read()).supplierOrder;
  expect(order.preview.positions.map((l:any)=>l.operation).sort()).toEqual(['purchase','sale']);
  expect((await send(order)).status).toBe(200);
  expect((await send(order)).status).toBe(409);
  const done=await read();
  expect(done.billing).toBe('M7');
  expect(done.supplierOrder.preview.snapshot).toBeNull();
  expect(done.supplierOrder.preview.bills[0].status).toBe('sent');
  expect((await pool.query("select id from line where supplier_order_id=$1 and process_step=6 and status='ordered'",[id])).rowCount).toBe(2);
});

test('Смешанный заказ · M7 → P2 из карточки для продажи и закупки только после оплаты',async()=>{
  await prepare();
  await pool.query("update line set process_id='mixed_order',process_step=6,quantity=2,cost_price=800 where id=$1",[lineId]);
  await pool.query(`insert into line(operation,process_id,process_step,status,supplier_order_id,parent_line_id,quantity,cost_price,supplier_id,nomenclature_id)
    select 'purchase',process_id,process_step,status,supplier_order_id,id,1,800,supplier_id,nomenclature_id from line where id=$1`,[lineId]);
  const preview=async()=> (await (await request('/ui/lines/'+lineId+'/card',{},'manager')).json() as any).supplierOrder.preview;
  expect((await billing('add',2,{...invoiceData,amount:'800'})).status).toBe(200);
  expect((await billing('send',3)).status).toBe(200);
  const unpaid=await preview();
  expect(unpaid.next).toBeNull();
  expect((await billing('pay',4,{invoice:unpaid.bills[0].id})).status).toBe(200);
  for (const role of ['admin','manager']) {
    const page=(await html(role)).split('id="billing"')[1]!;
    expect(page.split('<table>')[0]).toContain('Следующий шаг → P2');
  }
  const paid=await preview();
  expect(paid.positions).toHaveLength(2);
  expect(paid.next.title).toBe('P2');
  await pool.query("update line set version=version+1 where parent_line_id=$1",[lineId]);
  expect((await billing('next',5,{snapshot:paid.next.snapshot})).status).toBe(409);
  const snapshot=(await preview()).next.snapshot;
  expect((await billing('next',5,{snapshot},'admin')).status).toBe(200);
  expect((await billing('next',5,{snapshot})).status).toBe(409);
  expect((await pool.query("select id from line where supplier_order_id=$1 and process_step=8 and status='in_transit'",[id])).rowCount).toBe(2);
});

test('Дашборд менеджера показывает срок и убирает напоминание после фактической оплаты',async()=>{
  await prepare();
  const dashboard=async()=>{
    const r=await request('/manager',{headers:{accept:'text/html'}},'manager');
    expect(r.status).toBe(200);
    return r.text();
  };
  expect((await billing('add',2,invoiceData)).status).toBe(200);
  const {rows:[bill]}=await pool.query('select id from invoice where supplier_order_id=$1',[id]);
  const marker='data-testid="reminder-'+bill.id+'"';
  expect(await dashboard()).not.toContain(marker);
  await pool.query("update invoice set status='sent' where id=$1",[bill.id]);
  expect(await dashboard()).toContain('href="/line?card='+lineId+'">Передать на M7');
  expect((await billing('send',3)).status).toBe(200);
  for (const [delta,key] of [[-1,'late'],[0,'today'],[2,'later'],[null,'unknown']]) {
    await pool.query("update invoice set due_date=(now() at time zone 'Europe/Moscow')::date+$2::int where id=$1",[bill.id,delta]);
    const page=await dashboard();
    expect(page).toContain('data-period="'+key+'" '+marker);
    expect(page).toContain('href="/documents/supplier-orders/'+id+'#invoice-'+bill.id+'">Проверить оплату');
    expect(await html('manager')).toContain('id="invoice-'+bill.id+'"');
    expect(page).toContain('#invoice-'+bill.id);
  }
  expect((await billing('pay',4,{invoice:bill.id})).status).toBe(200);
  expect(await dashboard()).not.toContain(marker);
});

test('P1 → M7 → M15. Счёт, PDF, оплата и журнал',async()=>{
  await prepare();
  expect((await html()).includes('Добавить счёт')).toBe(true);
  const mine=await request('/lines?tasks=mine',{headers:{accept:'text/html'}},'manager');
  expect(await mine.text()).toContain('P1 · Проверить заказ и счёт поставщика');
  expect((await billing('send',2)).status).toBe(409);
  expect((await billing('add',2,invoiceData,'storekeeper')).status).toBe(403);
  expect((await billing('add',2,{...invoiceData,due:'2026-12-01'})).status).toBe(400);
  const pdf='%PDF-1.4\n%%EOF';
  const file=new File([pdf],'Счёт.pdf',{type:'application/pdf'});
  expect((await billing('add',2,{...invoiceData,file})).status).toBe(200);
  expect((await billing('add',3,invoiceData)).status).toBe(409);
  const {rows:[bill]}=await pool.query('select * from invoice where supplier_order_id=$1',[id]);
  expect(bill.amount).toBe('640.50');
  expect(bill.status).toBe('draft');
  const path='/documents/supplier-orders/'+id+'/invoices/'+bill.id+'/file';
  expect(await (await request(path,{},'manager')).text()).toBe(pdf);
  expect((await request(path,{},'storekeeper')).status).toBe(403);
  expect((await billing('pay',3,{invoice:bill.id})).status).toBe(409);
  expect((await billing('send',3)).status).toBe(200);
  expect(await stage()).toEqual({process_step:6,status:'ordered'});
  expect((await html()).includes('Подтвердить оплату')).toBe(true);
  expect((await billing('next',4)).status).toBe(409);
  const list=await request('/invoices',{headers:{accept:'text/html'}},'manager');
  expect(await list.text()).toContain('/documents/supplier-orders/'+id+'#billing');
  expect((await post('/invoices/'+bill.id+'/transition',{to:'paid'})).status).toBe(409);
  expect((await billing('pay',4,{invoice:lineId})).status).toBe(409);
  expect((await billing('pay',4,{invoice:bill.id})).status).toBe(200);
  expect((await billing('pay',4,{invoice:bill.id})).status).toBe(409);
  expect(await stage()).toEqual({process_step:6,status:'paid'});
  expect((await html()).includes('Следующий шаг → M15')).toBe(true);
  expect((await billing('next',5)).status).toBe(200);
  expect(await stage()).toEqual({process_step:7,status:'return'});
  expect((await html()).includes('Подтверждена оплата счёта № ВХ-501')).toBe(true);
  expect((await pool.query('select reference from step_evidence where line_id=$1 and process_step=6',[lineId])).rows[0].reference).toBe(bill.id);
});

test('Несколько счетов, фото и запрет преждевременной оплаты',async()=>{
  await prepare();
  const fake=new File(['text'],'test.jpg');
  expect((await billing('add',2,{...invoiceData,file:fake})).status).toBe(400);
  const file=new File([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')],'test.png');
  expect((await billing('add',2,{...invoiceData,file})).status).toBe(200);
  expect((await billing('add',3,{...invoiceData,number:'ВХ-502'})).status).toBe(200);
  expect((await billing('send',4)).status).toBe(200);
  const {rows}=await pool.query('select id from invoice where supplier_order_id=$1',[id]);
  expect((await billing('pay',5,{invoice:rows[0].id})).status).toBe(200);
  expect((await stage()).status).toBe('ordered');
  expect((await billing('next',6)).status).toBe(409);
  expect((await billing('pay',6,{invoice:rows[1].id})).status).toBe(200);
  expect((await stage()).status).toBe('paid');
});

test('Закрытый заказ открывается без кнопок перехода', async () => {
  await pool.query("update supplier_order set status='closed' where id=$1", [id]);
  const page = await html('admin');
  expect(page).toContain('Закрыт');
  expect(page).not.toContain('data-po-action=');
});
