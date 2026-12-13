import {beforeEach,expect,test} from 'bun:test';
import {request} from '../helpers/request.ts';
import {resetTo,seedRefs} from '../../db/seed.ts';
import {pool} from '../../src/db.ts';

const id='b0000000-0000-0000-0000-000000000001';
const root='/ui/lines/'+id;
const card=async()=>await (await request(root+'/card',{},'storekeeper')).json() as any;
const receive=(data:object,role='storekeeper')=>request(root+'/receive',{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(data)},role);
const upd={number:'УПД-101',date:'2026-12-13',quantity:'3',confirmed:true};
const moves=async()=> (await pool.query("select kind,quantity::int from stock_move where line_id=$1",[id])).rows;

beforeEach(async()=>{
  await seedRefs();
  await resetTo('happy');
  await pool.query(`with so as (insert into supplier_order(number,status,operation,counterparty_id)
    select 'TEST-K1','confirmed','purchase',supplier_id from line where id=$1 returning id)
    update line set supplier_order_id=so.id,process_step=8,status='acceptance',quantity=3,
      warehouse_id='44444444-4444-4444-4444-444444444401'
    from so where line.id=$1`,[id]);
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
