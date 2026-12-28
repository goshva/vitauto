import {test,expect,beforeEach} from 'bun:test';
import {seedRefs,seedExtra} from '../../db/seed.ts';
import {pool} from '../../src/db.ts';
import {request,USERS} from '../helpers/request.ts';

beforeEach(async()=>{await seedRefs();await seedExtra.clear()});

test('M13 — две роли, откат при ошибке в третьей позиции и защита версий',async()=>{
  const {rows:[order]}=await pool.query("insert into customer_order(number,operation,author_id) values ('V-3','sale',$1) returning id",[USERS.manager]);
  const ids=(await pool.query(`insert into line(customer_order_id,operation,status,quantity,process_id,process_step,nomenclature_id,supplier_id,cost_price)
    select $1,'sale','ordered',1,'virtual_buy',4,'77777777-7777-7777-7777-777777777701','66666666-6666-6666-6666-666666666604',120
    from generate_series(1,3) returning id`,[order.id])).rows.map(l=>l.id).sort();
  const post=(path:string,role:string,data:Record<string,string>)=>request('/ui/lines/'+path,
    {method:'POST',body:new URLSearchParams({tasks:'all',view:'all',...data})},role);
  const panel=async(role:string)=>{
    const html=await (await post('select-page',role,{ids:ids.join(','),selected:'true'})).text();
    const attrs=html.split('data-testid="step-next"')[1]!.split('</button>')[0]!;
    return {disabled:attrs.includes(' disabled'),data:{...JSON.parse(attrs.match(/hx-vals="([^"]+)"/)![1]!.replaceAll('&quot;','"')),confirmed:'true'}};
  };
  const initial=await panel('admin');
  expect(initial.disabled).toBe(true);
  expect((await post('step','admin',initial.data)).status).toBe(409);
  const manager=await panel('manager');
  expect(manager.disabled).toBe(false);
  expect(manager.data.virtualDecision).toBe('submit');
  expect((await post('step','manager',{...manager.data,virtualDecision:'approve'})).status).toBe(403);
  await pool.query('update line set cost_price=0 where id=$1',[ids[2]]);
  expect((await post('step','manager',manager.data)).status).toBe(409);
  expect((await pool.query("select id from audit_log where entity_id=any($1) and field='virtual_review'",[ids])).rows).toHaveLength(0);
  await pool.query('update line set cost_price=120 where id=$1',[ids[2]]);
  expect((await post('step','manager',manager.data)).status).toBe(200);
  expect((await post('step','admin',initial.data)).status).toBe(409);
  const admin=await panel('admin');
  expect(admin.disabled).toBe(false);
  expect(admin.data.virtualDecision).toBe('approve');
  expect((await post('step','admin',admin.data)).status).toBe(200);
  expect((await pool.query("select id from line where id=any($1) and process_step=5 and status='paid'",[ids])).rows).toHaveLength(3);
});
