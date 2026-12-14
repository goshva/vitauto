import {test,expect,beforeEach} from 'bun:test';
import {pool} from '../../src/db.ts';
import {seedRefs,resetTo} from '../../db/seed.ts';
import {request} from '../helpers/request.ts';

const path='/mechanic-services';
const line='b0000000-0000-0000-0000-000000000001';
const page=async(role:string)=> (await request(path,{},role)).text();
const post=(body:object,role='mechanic')=>request(path,{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(body)},role);
const save={action:'save',name:'Проверка '+crypto.randomUUID(),price:'5432.98',hours:'1.75',rate:'637.89',active:true};
const plan={action:'plan',service:'ed000000-0000-0000-0000-000000000001',line,version:1,date:'2099-01-01'};

beforeEach(async()=>{
  await seedRefs();
  await resetTo('happy');
  await pool.query("update line set status='to_stock' where id=$1",[line]);
});

test('Расценки видит только администратор. Механик выбирает активную услугу после прихода',async()=>{
  for (const role of ['manager','municipality','storekeeper']) expect((await request(path,{},role)).status).toBe(403);
  expect((await post(save)).status).toBe(403);
  expect((await post({...save,hours:'0'},'admin')).status).toBe(400);
  expect((await post(save,'admin')).status).toBe(200);
  const {rows:[s]}=await pool.query('select id,version from service_kind where name=$1',[save.name]);
  const data={...plan,service:s.id};
  expect((await post(data)).status).toBe(409);
  expect((await post(data,'admin')).status).toBe(403);
  await pool.query(`insert into stock_move(nomenclature_id,line_id,kind,quantity)
    select nomenclature_id,id,'receipt',1 from line where id=$1`,[line]);
  expect((await page('admin')).replace(/\s/g,'')).toContain('1116,31');
  const card=async()=>await (await request('/ui/lines/'+line+'/card',{},'mechanic')).json() as {work:{available:boolean;tasks:string}};
  expect((await card()).work.available).toBe(true);
  const html=await page('mechanic');
  expect(html).toContain(save.name);
  expect(html).toContain('1,75 н·ч');
  expect(html).not.toMatch(/5432|637[.,]89|Себестоимость|data-price|data-rate|₽/);
  const results=await Promise.all([post(data),post(data)]);
  expect(results.map(r=>r.status).sort()).toEqual([200,409]);
  expect((await card()).work.tasks).toContain(save.name);
  const change={...save,...s,active:false,hours:'2.00',name:'Архив '+s.id};
  expect((await post(change,'admin')).status).toBe(200);
  expect((await post(change,'admin')).status).toBe(409);
  expect(await page('mechanic')).not.toContain(change.name);
  const {rows:[job]}=await pool.query('select * from mechanic_plan where service_id=$1',[s.id]);
  expect(job.norm_hours).toBe(save.hours);
  expect(job.customer_price).toBe(save.price);
  expect((await post({action:'cancel',id:job.id})).status).toBe(200);
  expect((await post({...data,version:2})).status).toBe(409);
  expect(await page('mechanic')).not.toContain(save.name);
});
