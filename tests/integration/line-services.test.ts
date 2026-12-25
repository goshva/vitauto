import {beforeEach,expect,test} from 'bun:test';
import {request} from '../helpers/request.ts';
import {resetTo,seedRefs} from '../../db/seed.ts';
import {pool} from '../../src/db.ts';

const id='b0000000-0000-0000-0000-000000000001';
const root='/ui/lines/'+id;
const service=(n:number)=>'ed000000-0000-0000-0000-00000000000'+n;
const pair=[service(1),service(2)];
const card=async(role='manager')=>await (await request(root+'/card',{},role)).json() as any;
const post=(path:string,data:object,role:string)=>request(path,{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(data)},role);
const assign=(version:number,serviceIds=pair,role='manager')=>post(root+'/services',{version,serviceIds},role);
const count=async()=> (await pool.query('select * from mechanic_task where line_id=$1',[id])).rowCount;
const name=async()=> (await pool.query('select "serviceType" as name from line_view where id=$1',[id])).rows[0].name;

beforeEach(async()=>{
  await seedRefs();
  await resetTo('happy');
});

test('Выбор на N1–M2, без услуги, роли, отключение, версия и журнал',async()=>{
  const {version}=await card();
  for(const role of ['mechanic','storekeeper','municipality'])
    expect((await assign(version,pair,role)).status).toBe(403);
  expect((await assign(version,[service(1),service(1)])).status).toBe(400);
  expect((await assign(version,[service(5)])).status).toBe(409);
  expect((await assign(version)).status).toBe(200);
  expect((await assign(version,[])).status).toBe(409);
  expect(await count()).toBe(0);
  expect(await name()).toContain('Замена масла');
  expect(await name()).toContain('Замена передних');
  const admin=(await card('admin')).services.items.find((s:any)=>s.id===pair[0]);
  expect(admin.cost).toBe('510.00');
  expect(admin.price).toBe('1500.00');
  for(const role of ['manager','mechanic']){
    const {services}=await card(role);
    expect(services.items.filter((s:any)=>s.selected)).toHaveLength(2);
    expect(JSON.stringify(services)).not.toMatch(/"price"|"cost"|hourly_rate/);
  }
  for(const n of [2,3]){
    await pool.query('update line set process_step=$2 where id=$1',[id,n]);
    const current=await card('admin');
    expect(current.services.editable).toBe(true);
    expect((await assign(current.version,n===2?[service(1)]:[],'admin')).status).toBe(200);
  }
  expect(await name()).toBe('Без услуги');
  expect((await pool.query("select id from audit_log where entity_id=$1 and field='line_service'",[id])).rowCount).toBeGreaterThan(0);
});

test('Приёмка K1 открывает две задачи параллельно с размещением K2. Отмена плана возвращает одну задачу',async()=>{
  expect((await assign((await card()).version)).status).toBe(200);
  await pool.query(`with so as (insert into supplier_order(number,status,operation,counterparty_id)
    select 'TEST-SERVICE','confirmed','purchase',supplier_id from line where id=$1 returning id)
    update line set supplier_order_id=so.id,process_step=8,status='acceptance',quantity=1,
      warehouse_id='44444444-4444-4444-4444-444444444401' from so where line.id=$1`,[id]);
  const {version}=await card();
  expect((await assign(version,[])).status).toBe(409);
  expect(await count()).toBe(0);
  expect((await post(root+'/receive',{version,number:'TEST-SERVICE',date:'2026-12-14',quantity:'1',confirmed:true},'storekeeper')).status).toBe(200);
  expect(await count()).toBe(2);
  const mine=async()=> (await request('/lines?tasks=mine',{headers:{accept:'text/html'}},'mechanic')).text();
  expect(await mine()).toContain('Запланировать работы');
  for (const s of pair) {
    expect((await post('/mechanic-services',{action:'plan',service:s,line:id,version:1,date:'2099-01-01'},'mechanic')).status).toBe(200);
    expect(await count()).toBe(s===pair[0]?1:0);
  }
  expect(await mine()).not.toContain('Запланировать работы');
  const job=(await pool.query('select id from mechanic_plan where line_id=$1 limit 1',[id])).rows[0];
  expect((await post('/mechanic-services',{action:'cancel',id:job.id},'mechanic')).status).toBe(200);
  expect(await count()).toBe(1);
  expect((await card('storekeeper')).transfer.done_at).toBeNull();
});

test('Вид услуги хранится отдельно от работ и проверяет права и версию',async()=>{
  const {version,category,services}=await card('admin');
  expect(category.options.slice(0,4).map((o:{name:string})=>o.name))
    .toEqual(['Заказ-наряд','Запчасть','Ремонт','Инструмент']);
  const categoryId=category.options[1].id;
  const set=(value:string|null,v=version,role='admin')=>
    post(root+'/service-type',{version:v,categoryId:value},role);
  expect((await set(categoryId,version,'storekeeper')).status).toBe(403);
  expect((await set(service(1))).status).toBe(409);
  expect((await set(categoryId)).status).toBe(200);
  expect((await set(null)).status).toBe(409);
  const updated=await card('admin');
  expect(updated.category.name).toBe('Запчасть');
  expect(updated.services).toEqual(services);
  expect((await set(null,updated.version,'admin')).status).toBe(200);
  expect((await card()).category.id).toBeNull();
});
