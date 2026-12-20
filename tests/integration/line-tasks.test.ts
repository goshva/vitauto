import { beforeEach,expect,test } from 'bun:test';
import { request } from '../helpers/request.ts';
import { resetTo,seedRefs } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';

const id='b0000000-0000-0000-0000-000000000001';
const html=async(role:string,url='/lines')=>{
  const res=await request(url,{headers:{accept:'text/html'}},role);
  expect(res.status).toBe(200);
  return res.text();
};
const visible=(s:string)=>s.includes('data-testid="row-'+id+'"');
const place=(process:string|null,n:number|null,status:string)=>pool.query(
  'update line set process_id=$1,process_step=$2,status=$3 where id=$4',[process,n,status,id]);
beforeEach(async()=>{ await seedRefs(); await resetTo('happy');
  await pool.query("update customer_order set author_id='11111111-aaaa-1111-1111-111111111102' where number='TEST-HAPPY-001'"); });

test('Со склада — менеджер подтверждает готовность M11 в карточке и переходит на M12',async()=>{
  await place('stock',7,'ready_to_ship');
  const card=await (await request('/ui/lines/'+id+'/card',{},'manager')).json() as any;
  expect(card.route.current.nodes).toEqual(['M11']);
  expect(card.route.next.nodes).toEqual(['M12']);
  expect(card.route.blocks).toEqual([]);
  const move=(role:string,confirmed:boolean)=>request('/lines/step',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({dir:'next',confirmed,line:{id,version:card.version,process:'stock',step:7}}),
  },role);
  expect((await move('storekeeper',true)).status).toBe(403);
  expect((await move('manager',false)).status).toBe(409);
  const result=await move('manager',true);
  expect(await result.json()).toMatchObject({step:8,status:'ready_to_ship',processed:1});
  expect((await move('manager',true)).status).toBe(409);
  expect(await html('manager')).toContain('M12 · Отгрузочная ведомость');
  expect((await pool.query('select shipment_doc_id from line where id=$1',[id])).rows[0].shipment_doc_id).toBeNull();
});

test('Задачи зависят от узла и роли сессии, а не только от статуса',async()=>{
  await place('happy',8,'acceptance');
  expect(await html('storekeeper')).toContain('K1 · Приёмка');
  expect(visible(await html('admin','/lines?tasks=mine&role=storekeeper'))).toBe(false);
  expect(visible(await html('admin','/lines?tasks=all'))).toBe(true);
  await place('happy',10,'acceptance');
  expect(visible(await html('storekeeper'))).toBe(false);
  expect(visible(await html('manager'))).toBe(true);
  await place('virtual_buy',5,'paid');
  expect(visible(await html('admin'))).toBe(false);
  const all=await html('admin','/lines?tasks=all');
  expect(visible(all)).toBe(true);
  expect(all).toContain('class="row-mark row-final"');
  expect(all).not.toContain('/ui/lines/'+id+'/toggle');
  const mark=()=>request('/ui/lines/'+id+'/toggle',{method:'POST',body:new URLSearchParams({selected:'true',tasks:'all'})});
  expect((await mark()).status).toBe(409);
  const payments='/directories?kind=billing&type=virtual';
  expect(await html('manager',payments)).toContain('href="/line?card='+id+'"');
  expect((await request(payments,{},'mechanic')).status).toBe(403);
  await place('happy',6,'paid');
  expect((await mark()).status).toBe(200);
  expect(await html('manager','/lines?tasks=all')).toContain('/ui/lines/'+id+'/toggle');
  expect(visible(await html('storekeeper'))).toBe(false);
});

test('Совмещённый узел показывает каждому своё задание, завершённые строки исключены',async()=>{
  await place('defect',3,'assembly');
  expect(await html('storekeeper')).toContain('K8 · Розыск');
  expect(await html('manager')).toContain('M9 · Задание');
  for(const status of ['closed','cancelled','refused']){
    await place('defect',3,status);
    expect(visible(await html('storekeeper'))).toBe(false);
  }
});

test('Назначение процесса, опознание и сохранение режима при фильтрации',async()=>{
  await place(null,null,'new');
  expect(await html('admin')).toContain('Назначить процесс');
  expect(visible(await html('storekeeper'))).toBe(false);
  await place('happy',1,'new');
  await pool.query("update line set nomenclature_id=null,zone_id='99999999-9999-9999-9999-999999999904' where id=$1",[id]);
  expect(await html('admin')).toContain('A1 · Опознать');
  expect(await html('storekeeper','/ui/lines/panel?tasks=mine&status=new')).toContain('K8 · Розыск');
  expect(visible(await html('storekeeper','/ui/lines/panel?tasks=mine&status=reserve'))).toBe(false);
  const response=await request('/ui/lines/'+id+'/toggle',{method:'POST',
    headers:{'content-type':'application/x-www-form-urlencoded'},body:'view=sales&selected=true&tasks=mine'},'storekeeper');
  // В текущем селекторе «Мои задачи» сериализуется ролью вошедшего сотрудника.
  const panel=await response.text();
  expect(panel).toContain('id="task-role" name="tasks"');
  expect(panel).toContain('<option value="storekeeper" selected>Мои задачи');
});

for (const actor of ['admin','manager']) test('Входящую заявку принимает один сотрудник — '+actor,async()=>{
  await pool.query("update line_fact set client_order_number='123' where id=$1",[id]);
  await place(null,null,'new');
  const assigned=await request('/lines/'+id+'/process',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({processId:'happy',version:1,confirmed:true})},'admin');
  expect(assigned.status).toBe(200);
  const url='/lines?tasks=mine&clientNumber=123';
  for(const role of ['manager','admin']){
    expect(await html(role,url)).toContain('N1 → M2 · Принять заявку');
    expect(await html(role,url+'&view=purchases')).toContain('other-view-match');
    const card=await (await request('/ui/lines/'+id+'/card',{},role)).json() as any;
    expect(card.intake).toBe(true);
  }
  const receive=(role:string,confirmed=true,step=1,version=2)=>request('/lines/step',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({dir:'next',confirmed,line:{id,version,process:'happy',step}})},role);
  expect((await receive('storekeeper')).status).toBe(403);
  expect((await receive(actor,false)).status).toBe(409);
  expect((await receive(actor)).status).toBe(200);
  expect((await receive(actor==='admin'?'manager':'admin')).status).toBe(409);
  expect((await receive('manager',false,3,3)).status).toBe(409);
  expect(visible(await html('admin',url))).toBe(false);
  expect(await html('manager',url)).toContain('M2 · Поиск');
  const evidence=await pool.query('select process_step,reference from step_evidence where line_id=$1 order by process_step',[id]);
  expect(evidence.rows.map(r=>r.process_step)).toEqual([1,2]);
  expect(evidence.rows[0].reference).toBeTruthy();
  expect(evidence.rows[1].reference).toBe(evidence.rows[0].reference);
  const row=(await pool.query('select process_step,status,supplier_order_id from line where id=$1',[id])).rows[0];
  expect(row).toMatchObject({process_step:3,status:'new',supplier_order_id:null});
});

test('Уже открытая регистрация M1 завершается по локальному документу',async()=>{
  await place('happy',2,'new');
  const before=await (await request('/ui/lines/'+id+'/card',{},'manager')).json() as any;
  expect(before.intake).toBe(true);
  expect(before.timeline.steps[1].title).toContain('Vitauto');
  const res=await request('/lines/step',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({dir:'next',confirmed:true,line:{id,version:before.version,process:'happy',step:2}})},'manager');
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({step:3,status:'new'});
});
