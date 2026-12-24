import {createTransfer} from '../../src/zone-tasks.ts';
import {beforeEach,expect,test} from 'bun:test';
import {request,USERS} from '../helpers/request.ts';
import {resetTo,seedRefs} from '../../db/seed.ts';
import {pool} from '../../src/db.ts';
import {processLoad} from '../../src/process-load.ts';
import {queueFilter} from '../../src/process-filter.ts';

const id='b0000000-0000-0000-0000-000000000001';
const root='/ui/lines/'+id;
const card=async()=>await (await request(root+'/card',{},'storekeeper')).json() as any;
const post=(path:string,data:unknown,role='storekeeper')=>request(path,{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(data)},role);
const advance=async(role:string)=>{
  const {version,process,step}=await card();
  return post('/lines/step',{dir:'next',confirmed:true,line:{id,version,process,step}},role);
};
const act=(c:any,action:string,role='storekeeper')=>post(root+'/transfer',
  {version:c.version,taskId:c.transfer.id,action,confirmed:true},role);
const balances=async()=> (await pool.query(`select c.code,b.on_hand::int as qty,b.reserved::int as held
  from stock_balance b join storage_cell c on c.id=b.cell_id
  where b.nomenclature_id=(select nomenclature_id from line where id=$1) order by c.code`,[id])).rows;

beforeEach(async()=>{
  await seedRefs();
  await resetTo('happy');
  // W1: коммерческие изменения требуют реального автора клиентского заказа.
  await pool.query("update customer_order set author_id='11111111-aaaa-1111-1111-111111111102' where number='TEST-HAPPY-001'");
  await pool.query(`update line set process_step=11,status='assembly',quantity=3,
    warehouse_id='44444444-4444-4444-4444-444444444401',cell_id='88888888-8888-8888-8888-888888888802'
    where id=$1`,[id]);
  await pool.query(`insert into stock_move(nomenclature_id,warehouse_id,cell_id,kind,quantity,line_id,author_id)
    select nomenclature_id,warehouse_id,cell_id,k,q,case when own then id end,$2
    from line cross join (values('receipt',6,true),('reserve',2,true),('reserve',3,false)) m(k,q,own)
    where id=$1`,[id,USERS.manager]);
});

test('Задание появляется при переходе, просмотр не перемещает, выполнение переносит собственный резерв один раз',async()=>{
  expect((await advance('manager')).status).toBe(200);
  const c=await card();
  expect(c.transfer.destination).toContain('K-01');
  expect(await (await request('/lines?tasks=mine',{headers:{accept:'text/html'}},'storekeeper')).text()).toContain('Перемещение · Просмотреть');
  expect((await act(c,'seen','admin')).status).toBe(403);
  expect((await act(c,'done')).status).toBe(409);
  expect((await advance('storekeeper')).status).toBe(409);
  expect((await act(c,'seen')).status).toBe(200);
  expect(await balances()).toEqual([{code:'A-01',qty:6,held:5}]);
  const results=await Promise.all([act(c,'done'),act(c,'done')]);
  expect(results.map(r=>r.status).sort()).toEqual([200,409]);
  expect(await balances()).toEqual([{code:'A-01',qty:3,held:3},{code:'K-01',qty:3,held:2}]);
  expect((await card()).transfer.done_at).toBeTruthy();
  expect((await advance('storekeeper')).status).toBe(200);
  const next=await card();
  expect(next.transfer.destination).toContain('S-01');
  expect(next.transfer.seen_at).toBeNull();
  expect((await pool.query("select id from stock_move where kind='expense' and line_id=$1",[id])).rowCount).toBe(0);
});

test('Чужой резерв после просмотра блокирует перемещение без частичной записи',async()=>{
  expect((await advance('manager')).status).toBe(200);
  const c=await card();
  expect((await act(c,'seen')).status).toBe(200);
  await pool.query(`insert into stock_move(nomenclature_id,warehouse_id,cell_id,kind,quantity)
    select nomenclature_id,warehouse_id,cell_id,'reserve',1 from line where id=$1`,[id]);
  expect((await act(c,'done')).status).toBe(409);
  expect((await card()).transfer.done_at).toBeNull();
  expect(await balances()).toEqual([{code:'A-01',qty:6,held:6}]);
});

test('При неполном адресном резерве сохраняется проверка общего свободного остатка',async()=>{
  expect((await advance('manager')).status).toBe(200);
  const c=await card();
  expect((await act(c,'seen')).status).toBe(200);
  await pool.query(`insert into stock_move(nomenclature_id,kind,quantity)
    select nomenclature_id,'reserve',1 from line where id=$1`,[id]);
  const r=await act(c,'done');
  expect(r.status).toBe(409);
  expect(await r.text()).toContain('свободного остатка по артикулу');
  expect(await balances()).toEqual([{code:'A-01',qty:6,held:5}]);
});

test('M3 переносит безадресный резерв в партию и не выдаёт повторного задания на M9',async()=>{
  await pool.query("delete from stock_move where kind='reserve'");
  await pool.query("update line set process_id='stock',process_step=3,status='new',cell_id=null,warehouse_id=null where id=$1",[id]);
  const {version,process,step}=await card();
  expect((await post('/lines/step',{dir:'next',confirmed:true,reserve:true,line:{id,version,process,step}},'admin')).status).toBe(200);
  const c=await card();
  expect(c.transfer.source).toContain('A-01');
  const managerCard=async()=>await (await request(root+'/card',{},'manager')).json() as any;
  const progress=async()=>await (await request(root+'/transfer',{},'manager')).json() as any;
  const waiting=await managerCard();
  expect(waiting.transfer.waitingForKeeper).toBe(true);
  expect(c.transfer.waitingForKeeper).toBeUndefined();
  expect(waiting.route.next.nodes).toContain('M9');
  expect((await progress()).seen_at).toBeNull();
  const pending=(await processLoad()).find(l=>l.id===id)!;
  expect(queueFilter('stock.4.waiting.manager').matches(pending)).toBe(true);
  expect(queueFilter('stock.4.ready.manager').matches(pending)).toBe(false);
  expect(queueFilter('stock.4.ready.storekeeper').matches(pending)).toBe(true);
  expect(queueFilter('stock.4.ready.admin').matches(pending)).toBe(true);
  const dashboard=await (await request('/manager',{headers:{accept:'text/html'}},'manager')).text();
  expect(dashboard).toContain('Ожидание кладовщика');
  expect(dashboard).toContain('stock.4.waiting.manager');
  expect((await act(c,'seen')).status).toBe(200);
  expect((await progress()).seen_at).toBeTruthy();
  expect((await advance('manager')).status).toBe(409);
  expect((await act(c,'done')).status).toBe(200);
  expect((await progress()).done_at).toBeTruthy();
  expect((await managerCard()).transfer.waitingForKeeper).toBeUndefined();
  const ready=(await processLoad()).find(l=>l.id===id)!;
  expect(queueFilter('stock.4.waiting.manager').matches(ready)).toBe(false);
  expect(queueFilter('stock.4.ready.manager').matches(ready)).toBe(true);
  expect(await balances()).toEqual([{code:'A-01',qty:3,held:0},{code:'K-01',qty:3,held:3}]);
  expect((await advance('manager')).status).toBe(200);
  expect((await managerCard()).nodes).toContain('M9');
  expect((await card()).transfer.done_at).toBeTruthy();
  expect((await pool.query('select * from zone_task where line_id=$1',[id])).rowCount).toBe(1);
});

test('До подтверждения нельзя подменить ячейку вручную или провести устаревшее задание',async()=>{
  expect((await advance('manager')).status).toBe(200);
  const c=await card();
  expect((await post('/lines/'+id+'/cell',{cellId:'88888888-8888-8888-8888-888888888803'})).status).toBe(409);
  expect((await act(c,'seen')).status).toBe(200);
  await pool.query('update line set version=version+1 where id=$1',[id]);
  expect((await act(c,'done')).status).toBe(409);
  expect((await act(await card(),'done')).status).toBe(200);
});

test('M9 — администратор подтверждает перемещение с резервом и записью в журнал',async()=>{
  const db=await pool.connect();
  try {
    await db.query('begin');
    await createTransfer(db,id,'happy',11);
    await db.query('commit');
  } finally { await db.query('rollback'); db.release(); }
  const c=await (await request(root+'/card',{},'admin')).json() as any;
  expect(c.transfer.canAct).toBe(true);
  expect(c.transfer.adminPlacement).toBe('M9');
  expect((await act(c,'seen','admin')).status).toBe(200);
  expect((await act(c,'done','admin')).status).toBe(200);
  expect(await balances()).toEqual([{code:'A-01',qty:3,held:3},{code:'K-01',qty:3,held:2}]);
  expect((await pool.query(`select id from audit_log where entity_id=$1 and field='zone_task'
    and role='admin' and user_id=$2 and details->>'taskId'=$3 and comment like '%M9%'`,
    [id,USERS.admin,c.transfer.id])).rowCount).toBe(2);
  expect((await advance('admin')).status).toBe(200);
});

test('M11 — администратор перемещает резерв в S-01 и подтверждает готовность к M12',async()=>{
  expect((await advance('manager')).status).toBe(200);
  const k3=await card();
  for(const action of ['seen','done']) expect((await act(k3,action)).status).toBe(200);
  expect((await advance('admin')).status).toBe(200);
  const c=await (await request(root+'/card',{},'admin')).json() as any;
  expect(c.transfer.adminPlacement).toBe('M11');
  expect(c.transfer.canAct).toBe(true);
  expect(c.transfer.source).toContain('K-01');
  expect(c.transfer.destination).toContain('S-01');
  expect((await advance('admin')).status).toBe(409);
  for(const action of ['seen','done']) expect((await act(c,action,'admin')).status).toBe(200);
  expect(await balances()).toContainEqual({code:'S-01',qty:3,held:2});
  expect((await pool.query(`select id from audit_log where entity_id=$1 and field='zone_task'
    and role='admin' and user_id=$2 and details->>'taskId'=$3 and comment like '%M11%'`,
    [id,USERS.admin,c.transfer.id])).rowCount).toBe(2);
  expect((await advance('admin')).status).toBe(200);
  expect((await card()).nodes).toContain('M12');
});
