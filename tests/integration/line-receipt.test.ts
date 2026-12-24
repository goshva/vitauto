import {beforeEach,expect,test} from 'bun:test';
import {request,USERS} from '../helpers/request.ts';
import {resetTo,seedRefs} from '../../db/seed.ts';
import {pool} from '../../src/db.ts';
import {processLoad} from '../../src/process-load.ts';
import {repairMixedTransfer} from '../../src/repair-mixed-transfer.ts';

const id='b0000000-0000-0000-0000-000000000001';
const root='/ui/lines/'+id;
const card=async(role='storekeeper')=>await (await request(root+'/card',{},role)).json() as any;
const receive=(data:object,role='storekeeper')=>request(root+'/receive',{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(data)},role);
const upd={number:'УПД-101',date:'2026-12-13',quantity:'3',confirmed:true};
const moves=async()=> (await pool.query("select kind,quantity::int from stock_move where line_id=$1",[id])).rows;

beforeEach(async()=>{
  await seedRefs();
  await resetTo('happy');
  await pool.query("update customer_order set author_id='11111111-aaaa-1111-1111-111111111102' where number='TEST-HAPPY-001'");
  await pool.query(`with so as (insert into supplier_order(number,status,operation,counterparty_id)
    select 'TEST-K1','confirmed','purchase',supplier_id from line where id=$1 returning id)
    update line set supplier_order_id=so.id,process_step=8,status='acceptance',quantity=3,
      warehouse_id='44444444-4444-4444-4444-444444444401'
    from so where line.id=$1`,[id]);
});

test('Смешанный заказ · резерв 1 + закупка 1, один УПД, размещение в K-01, общее задание',async()=>{
  const post=(url:string,data:object,role:string)=>request(url,{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify(data)},role);
  const advance=async(role:string)=>{
    const {version,process,step}=await card();
    const r=await post('/lines/step',{dir:'next',confirmed:true,line:{id,version,process,step}},role);
    if(!r.ok) throw Error(await r.text());
  };
  await pool.query(`update line set process_id='mixed_order',status='in_transit',quantity=2,cost_price=800,
    cell_id=(select id from storage_cell where code='K-01' and warehouse_id=line.warehouse_id) where id=$1`,[id]);
  await pool.query(`insert into stock_move(nomenclature_id,warehouse_id,cell_id,kind,quantity,line_id,author_id)
    select nomenclature_id,warehouse_id,cell_id,k,1,id,'11111111-aaaa-1111-1111-111111111102' from line cross join (values('receipt'),('reserve')) m(k) where id=$1`,[id]);
  const {rows:[child]}=await pool.query(`insert into line(operation,parent_line_id,supplier_order_id,supplier_id,
    process_id,process_step,status,nomenclature_id,quantity,cost_price)
    select 'purchase',id,supplier_order_id,supplier_id,process_id,process_step,status,nomenclature_id,1,800
    from line where id=$1 returning id`,[id]);
  const state=async()=> (await processLoad()).find(l=>l.id===id)!;
  expect((await state()).kind).toBe('waiting');
  await advance('manager');
  expect((await card()).transfer).toBeNull();
  // Старое задание: закупка осталась на P2, продажу пытаются целиком вернуть в приёмку.
  await pool.query("update line set process_step=8,status='in_transit' where id=$1",[child.id]);
  const {rows:[old]}=await pool.query(`insert into zone_task(line_id,process_id,process_step,nomenclature_id,
    quantity,warehouse_id,source_cell,target_cell,target_zone,seen_at)
    select l.id,l.process_id,l.process_step,l.nomenclature_id,l.quantity,l.warehouse_id,l.cell_id,c.id,c.zone_id,now()
    from line l join storage_cell c on c.warehouse_id=l.warehouse_id and c.code='P-01' where l.id=$1 returning id`,[id]);
  expect((await state()).kind).toBe('blocked');
  await repairMixedTransfer(old.id);
  expect((await pool.query("select id from audit_log where details->'cancelledTask'->>'id'=$1 and new_value='Отменено'",[old.id])).rowCount).toBe(1);
  expect(await moves()).toHaveLength(2);
  const c=await card();
  expect(c.transfer).toBeNull();
  expect(Number(c.receiving.quantity)).toBe(1);
  expect((await state()).kind).toBe('waiting');
  const data={...upd,quantity:'1',version:c.version};
  expect((await receive({...data,quantity:'2'})).status).toBe(409);
  const response=await receive(data);
  if(!response.ok) throw Error(await response.text());
  expect((await receive(data)).status).toBe(409);
  const k=await card();
  expect(k.transfer.source).toContain('P-01');
  expect(k.transfer.destination).toContain('K-01');
  expect(Number(k.transfer.quantity)).toBe(1);
  for(const action of ['seen','done']) {
    const r=await post(root+'/transfer',{version:k.version,taskId:k.transfer.id,confirmed:true,action},'storekeeper');
    if(!r.ok) throw Error(await r.text());
  }
  expect(Number((await card()).transfer.held)).toBe(2);
  expect((await pool.query("select distinct author_id from stock_move where line_id=$1 and kind='reserve'",[id])).rows)
    .toEqual([{author_id:'11111111-aaaa-1111-1111-111111111102'}]);
  await advance('storekeeper');
  expect((await card()).step).toBe(11);
  expect((await pool.query('select process_step from line where id=$1',[child.id])).rows[0].process_step).toBe(11);
  await advance('manager');
  expect((await card()).step).toBe(12);
  expect((await pool.query("select id from stock_move where line_id=$1 and kind='unreserve'",[id])).rowCount).toBe(0);
  await pool.query(`insert into stock_move(nomenclature_id,warehouse_id,cell_id,kind,quantity,line_id)
    select nomenclature_id,warehouse_id,cell_id,'unreserve',1,id from line where id=$1`,[id]);
  await expect(advance('manager')).rejects.toThrow('полный резерв');
});

test('K1 — администратор подтверждает приёмку от своего имени в журнале строки и УПД',async()=>{
  const {version,receiving,zones}=await card('admin');
  expect(receiving.canAct).toBe(true);
  expect(zones.length).toBeGreaterThan(0);
  expect((await card('manager')).receiving.canAct).toBe(false);
  const response=await receive({...upd,version},'admin');
  expect(response.status).toBe(200);
  const {receipt}=await response.json() as {receipt:string};
  expect((await card()).step).toBe(9);
  const {rows}=await pool.query(`select entity,user_id,role,comment from audit_log
    where (entity='line' and entity_id=$1 and action='step' and details->>'receipt'=$2::uuid::text)
       or (entity='receipt' and entity_id=$2 and action='create') order by entity`,[id,receipt]);
  expect(rows).toEqual(['line','receipt'].map(entity=>({entity,user_id:USERS.admin,role:'admin',
    comment:'Приёмку по УПД подтвердил администратор.'})));
});

test('K1 проверяет роль, версию, подтверждение, количество и формат файла до проведения',async()=>{
  const {version,receiving}=await card();
  expect(receiving.canAct).toBe(true);
  const data={...upd,version};
  expect((await receive(data,'manager')).status).toBe(403);
  expect((await receive({...data,version:version+1})).status).toBe(409);
  expect((await receive({...data,confirmed:false})).status).toBe(400);
  expect((await receive({...data,quantity:'2'})).status).toBe(409);
  expect((await receive({...data,attachment:{filename:'test.pdf',content:'YWJj'}})).status).toBe(400);
  expect(await moves()).toEqual([]);
  expect((await card()).step).toBe(8);
});

test('Параллельное проведение УПД создаёт один приход и одно задание K2',async()=>{
  const content=Buffer.from('%PDF-1.4 test').toString('base64');
  const data={...upd,version:(await card()).version,attachment:{filename:'test.pdf',content}};
  const responses=await Promise.all([receive(data),receive(data)]);
  expect(responses.map(r=>r.status).sort()).toEqual([200,409]);
  const c=await card();
  expect(c.step).toBe(9);
  expect(c.receipt.date).toBe('13.12.2026');
  expect(c.receipt.number).toBe(upd.number);
  expect(await (await request('/lines/step/evidence/'+c.receipt.file,{},'manager')).text()).toBe('%PDF-1.4 test');
  expect(c.transfer.source).toContain('P-01');
  expect(c.transfer.seen_at).toBeNull();
  expect(c.transfer.done_at).toBeNull();
  expect(await moves()).toEqual([{kind:'receipt',quantity:3}]);
  expect((await pool.query('select id from zone_task where line_id=$1',[id])).rowCount).toBe(1);
  expect((await pool.query('select s.status from supplier_order s join line l on l.supplier_order_id=s.id where l.id=$1',[id])).rows[0].status).toBe('received');
});

test('Нет места на складе — приёмка откатывается, после разблокировки проходит без фото',async()=>{
  const data={...upd,version:(await card()).version};
  const cells=await pool.query(`update storage_cell set blocked=true where not blocked
    and zone_id in (select id from warehouse_zone where code in ('BG','SM')) returning id`);
  try {
    expect((await receive(data)).status).toBe(409);
    expect(await moves()).toEqual([]);
    expect((await card()).step).toBe(8);
    expect((await pool.query('select id from receipt where number=$1',[upd.number])).rowCount).toBe(0);
  } finally {
    await pool.query('update storage_cell set blocked=false where id=any($1::uuid[])',[cells.rows.map(c=>c.id)]);
  }
  expect((await receive(data)).status).toBe(200);
  expect((await card()).step).toBe(9);
});

test('K2 — администратор принимает задание, подтверждает размещение и переходит дальше',async()=>{
  expect((await receive({...upd,version:(await card()).version})).status).toBe(200);
  const post=(path:string,data:object,role='admin')=>request(path,{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify({...data,confirmed:true})},role);
  const k=await card('admin');
  expect(k.transfer.canAct).toBe(true);
  const transfer=(action:string,role='admin')=>post(root+'/transfer',{taskId:k.transfer.id,version:k.version,action},role);
  expect((await transfer('done')).status).toBe(409);
  expect((await transfer('seen','manager')).status).toBe(403);
  expect((await transfer('seen')).status).toBe(200);
  expect((await transfer('done','storekeeper')).status).toBe(409);
  expect((await transfer('done')).status).toBe(200);
  const {version,process,step,transfer:task}=await card('admin');
  expect(task.done_at).toBeTruthy();
  expect((await pool.query(`select id from audit_log where entity_id=$1 and field='zone_task'
    and role='admin' and user_id=$2 and details->>'taskId'=$3 and comment is not null`,
    [id,USERS.admin,k.transfer.id])).rowCount).toBe(2);
  const res=await post('/lines/step',{dir:'next',line:{id,version,process,step}});
  if(!res.ok) throw Error(await res.text());
  expect((await card('admin')).step).toBe(step+1);
});
