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
