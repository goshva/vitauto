import {beforeEach,expect,test} from 'bun:test';
import {request} from '../helpers/request.ts';
import {resetTo,seedRefs} from '../../db/seed.ts';
import {pool} from '../../src/db.ts';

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
