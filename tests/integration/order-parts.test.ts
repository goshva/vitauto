import { test,expect } from 'bun:test';
import { request, USERS, htmlRequest } from '../helpers/request.ts';
import { pool } from '../../src/db.ts';
import { seedRefs,resetTo } from '../../db/seed.ts';

test('Одинаковые номера не смешивают заказы. Частичный переход закрепляет отдельный подзаказ',async()=>{
  await seedRefs();
  await resetTo('happy');
  const actor = USERS.admin;
  const {rows:orders} = await pool.query("insert into customer_order(number,operation) values ('TEST-X','sale'),('TEST-X','sale') returning id");
  const create = async (id:string,n:number) => (await pool.query(`insert into line(customer_order_id,operation,status,quantity,process_id,process_step)
    select $1,'sale','new',1,'happy',1 from generate_series(1,$2::int) returning id`,[id,n])).rows.map(r=>r.id as string);
  const a = await create(orders[0].id,3), b=await create(orders[1].id,2);
  const clear = ()=>pool.query('delete from line_selection where actor_id=$1',[actor]);
  const select = (ids:string[])=>request('/ui/lines/select-page',{method:'POST',
    body:new URLSearchParams({ids:ids.join(','),selected:'true',tasks:'all'})});
  const advance = (ids:string[],orderScope?:string)=>request('/lines/step',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({dir:'next',confirmed:true,selection:{process:'happy',step:1,ids,orderScope}})});
  await clear();
  const index = await htmlRequest('/lines?mode=orders&number=TEST-X');
  expect(index.body.match(/data-testid="open-order"/g)).toHaveLength(2);
  const key=(await pool.query('select order_key from line_order_scope where id=$1',[a[0]])).rows[0].order_key;
  const detail=await htmlRequest('/lines?tasks=all&orderKey='+key);
  expect(detail.body).toContain('data-rows="3"');
  expect(detail.body.match(/data-ready="true"/g)).toHaveLength(3);
  expect(detail.body).toContain('Выбрать готовые (3)');
  expect(detail.body).not.toContain(b[0]!);
  expect((await select([a[0]!,b[0]!])).status).toBe(409);
  await pool.query('insert into line_selection(line_id,actor_id) select unnest($1::uuid[]),$2',[[a[0],b[0]],actor]);
  expect(await (await advance([a[0]!,b[0]!])).text()).toContain('different_orders');
  await clear();
  expect((await select(a.slice(0,2))).status).toBe(200);
  expect((await select(b)).status).toBe(409);
  const review = async()=> (await htmlRequest('/lines?tasks=all&orderKey='+key)).body;
  expect(await review()).toContain('Готовы к переходу · 2 из 2');
  await pool.query("update line set status='paid' where id=$1",[a[0]]);
  const blocked=await review();
  expect(blocked).toContain('Готовы к переходу · 1 из 2');
  expect(blocked).toContain('Выбрать готовые (1)');
  expect(blocked).toContain('data-ready="false"');
  expect(blocked).toContain('Статус строки расходится с картой');
  expect(blocked).toMatch(/data-testid="step-next"[^>]+ disabled/);
  await pool.query("update line set status='new' where id=$1",[a[0]]);
  expect(await (await advance(a.slice(0,2),key+'/0/2')).text()).toContain('order_changed');
  const result = await advance(a.slice(0,2),key+'/0/3');
  const body = await result.text();
  expect(result.status,body).toBe(200);
  const part=JSON.parse(body).part;
  expect(part.split).toBe(true);
  expect((await htmlRequest('/lines?tasks=all&orderKey='+key+'&part='+part.number)).body).toContain('data-rows="2"');
  expect((await select([a[2]!])).status).toBe(409);
  await clear();
  expect((await select(b)).status).toBe(200);
  const all=await advance(b);
  expect(await all.text()).toContain('"split":false');
  const final=(await pool.query('select id,process_step from line where id=any($1)',[[...a,...b]])).rows;
  for (const l of final) expect(l.process_step).toBe(l.id===a[2]?1:3);
  const list=(await htmlRequest('/lines?mode=orders&number=TEST-X')).body;
  expect(list).toContain('Подзаказ №'+part.number);
  expect(list).toContain('--pct:8%');
  expect(list).toContain('--pct:13%');
  expect(list).toContain('--pct:0%');

  // Вернём тестовые позиции на исходный узел, сохранив два разных подзаказа.
  await pool.query("update line set process_step=1 where id=any($1)",[a]);
  const preview=async()=> (await htmlRequest('/lines?mode=orders&number=TEST-X')).body;
  const tokens=(html:string)=>[...html.matchAll(/name="group" value="([a-f0-9]+)"/g)].map(m=>m[1]!);
  const post=async(groups:string[])=>{
    const body=new URLSearchParams({key,view:'sales',confirmed:'true',number:'TEST-X'});
    for(const token of groups) body.append('group',token);
    return (await request('/ui/lines/send-order',{method:'POST',body})).text();
  };
  const page=await preview();
  expect(page).toContain('Готово 3 из 3');
  expect(tokens(page)).toHaveLength(2);
  await pool.query('update line set version=version+1 where id=$1',[a[0]]);
  expect(await post(tokens(page))).toContain('Ничего не отправлено');
  const current=tokens(await preview());
  expect(await post(current)).toContain('Переведено строк — 3 из 3');
  expect(await post(current)).toContain('Ничего не отправлено');
  expect((await pool.query('select id from line where id=any($1) and process_step=3',[a])).rowCount).toBe(3);
  const selection=await pool.query('select line_id from line_selection where actor_id=$1',[actor]);
  expect(selection.rows.map(r=>r.line_id).sort()).toEqual([...b].sort());
});
