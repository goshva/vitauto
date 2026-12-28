import {beforeEach,expect,test} from 'bun:test';
import {seedExtra,seedRefs} from '../../db/seed.ts';
import {pool} from '../../src/db.ts';
import {request,USERS} from '../helpers/request.ts';
import {readyOrders} from '../../src/order-ready.ts';

const part='77777777-7777-7777-7777-777777777701';
const q=async(sql:string,params:unknown[]=[]) => (await pool.query(sql,params)).rows;
const form=(path:string,data:Record<string,string>)=>request('/ui/lines/'+path,
  {method:'POST',body:new URLSearchParams({tasks:'all',view:'all',...data})},'manager');

beforeEach(async()=>{await seedRefs();await seedExtra.clear()});

async function order(count:number,receipt=false){
  const [o]=await q("insert into customer_order(number,operation,author_id) values ('BATCH-101','sale',$1) returning id",[USERS.manager]);
  const shipment=async()=> (await q("insert into shipment(number,status,customer_order_id) values ($1,'shipped',$2) returning id",
    ['ОТ-'+crypto.randomUUID().slice(0,8),o.id]))[0].id;
  const doc=receipt?await shipment():null;
  const ids:string[]=(await q(`insert into line(customer_order_id,operation,status,quantity,process_id,process_step,nomenclature_id,shipment_doc_id)
    select $1,'sale',$2,1,'stock',$3,$4,$5 from generate_series(1,$6::int) returning id`,
    [o.id,receipt?'shipped':'new',receipt?10:3,part,doc,count])).map(r=>r.id);
  const move=(kind:string,n:number)=>q(`insert into stock_move(nomenclature_id,warehouse_id,cell_id,kind,quantity,line_id)
    select nomenclature_id,'44444444-4444-4444-4444-444444444401','88888888-8888-8888-8888-888888888802',$2,$3,id
    from line where id=any($1)`,[kind==='receipt'?[ids[0]]:ids,kind,n]);
  await move('receipt',count);
  if(receipt) await move('expense',1);
  const panel=async()=>{
    const r=await form('select-page',{ids:ids.join(','),selected:'true'});
    expect(r.status).toBe(200);
    return r.text();
  };
  const button=async()=>{
    const html=await panel();
    const attrs=html.split('data-testid="step-next"')[1]!.split('</button>')[0]!;
    expect(attrs).not.toContain(' disabled');
    return JSON.parse(attrs.match(/hx-vals="([^"]+)"/)![1]!.replaceAll('&quot;','"')) as Record<string,string>;
  };
  const state=()=>q('select process_step,status from line where id=any($1)',[ids]);
  return {ids,doc,shipment,panel,button,state,move};
}

for(const count of [1,3]){
  test('M2 → M3, подтверждённый резерв и защита от повтора, строк '+count,async()=>{
    const o=await order(count);
    const data={...await o.button(),confirmed:'true'};
    expect((await form('step',data)).status).toBe(200);
    expect((await o.state()).every(l=>l.process_step===4 && l.status==='reserve')).toBe(true);
    expect((await form('step',data)).status).toBe(409);
    expect(await q("select id from stock_move where kind='reserve' and author_id=$1",[USERS.manager])).toHaveLength(count);
  });
  test('N2a → M15 по одной ведомости, журнал каждой строки, строк '+count,async()=>{
    const o=await order(count,true);
    const data=await o.button();
    expect(data.receiptShipment).toBe(o.doc);
    expect((await form('step',data)).status).toBe(409);
    expect((await form('step',{...data,confirmed:'true'})).status).toBe(200);
    expect((await o.state()).every(l=>l.process_step===11 && l.status==='shipped')).toBe(true);
    expect(await q(`select entity_id from audit_log where entity_id=any($1) and user_id=$2 and action='step'
      and details->'customerReceipt'->>'shipment'=$3`,[o.ids,USERS.manager,o.doc])).toHaveLength(count);
  });
}

test('Суммарная нехватка отменяет резерв всей группы, устаревшие версии отклоняются',async()=>{
  const o=await order(3);
  const data={...await o.button(),confirmed:'true'};
  await q("update stock_move set quantity=2 where kind='receipt'");
  expect(await o.panel()).toContain('Суммарно требуется 3, доступно 2');
  expect((await form('step',data)).status).toBe(409);
  expect(await q("select id from stock_move where kind='reserve'")).toHaveLength(0);
  expect((await o.state()).every(l=>l.process_step===3)).toBe(true);
  await o.move('receipt',1);
  await q('update line set version=version+1 where id=$1',[o.ids[1]]);
  expect((await form('step',data)).status).toBe(409);
  expect(await q("select id from stock_move where kind='reserve'")).toHaveLength(0);
});

test('Несколько ведомостей нельзя подтвердить одним нажатием',async()=>{
  const o=await order(3,true);
  const data=await o.button();
  await q('update line set shipment_doc_id=$1 where id=$2',[await o.shipment(),o.ids[1]]);
  expect((await form('step',{...data,confirmed:'true'})).status).toBe(409);
  expect((await o.state()).every(l=>l.process_step===10)).toBe(true);
  expect(await o.panel()).toContain('по одной ведомости');
});

test('Список заказов проводит готовую группу M2 по проверенному составу',async()=>{
  const o=await order(3);
  const [{order_key:key}]=await q('select order_key from line_order_scope where id=$1',[o.ids[0]]);
  const group=(await readyOrders([key],'sale','manager')).get(key)![0]!;
  expect(group.label).toContain('Зарезервировать');
  expect((await form('send-order',{key,group:group.token,confirmed:'true',view:'sales'})).status).toBe(200);
  expect((await o.state()).every(l=>l.process_step===4)).toBe(true);
});

test('В списке заказов подтверждение получения требует явного выбора ведомости',async()=>{
  const o=await order(3,true);
  const [{order_key:key}]=await q('select order_key from line_order_scope where id=$1',[o.ids[0]]);
  const r=await request('/lines?mode=orders&view=sales&number=BATCH-101',{headers:{accept:'text/html'}},'manager');
  const html=await r.text();
  expect(html).toContain('Подтверждаю получение клиентом по ведомости');
  const token=html.match(/name="group" data-receipt value="([^"]+)"/)?.[1];
  expect(token).toBeTruthy();
  expect((await form('send-order',{key,group:token!,confirmed:'true',view:'sales'})).status).toBe(200);
  expect((await o.state()).every(l=>l.process_step===11)).toBe(true);
});

