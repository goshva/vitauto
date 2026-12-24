import { beforeEach,expect,test } from 'bun:test';
import { request } from '../helpers/request.ts';
import { resetTo,seedRefs } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';

const id='b0000000-0000-0000-0000-000000000001';
beforeEach(async()=>{
  await seedRefs();
  await resetTo('happy');
  await pool.query("update customer_order set author_id='11111111-aaaa-1111-1111-111111111102' where number='TEST-HAPPY-001'");
  await pool.query("update line set process_step=11,status='assembly' where id=$1",[id]);
});
const card = async(role:string) => (await request('/ui/lines/'+id+'/card',{},role)).json() as Promise<any>;
async function move(role:string,confirmed=true,attachment?:{filename:string;content:string}) {
  const {version,step,process}=await card(role);
  return request('/lines/step',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({dir:'next',confirmed,line:{id,version,step,process},attachment})},role);
}

test('M9 создаёт задание, K3 требует подтверждения кладовщика без обязательного фото',async()=>{
  expect((await card('manager')).route.docs).toEqual([]);
  expect((await move('manager',false)).status).toBe(409);
  expect((await move('manager')).status).toBe(200);
  const c=await card('storekeeper');
  expect(c.step).toBe(12);
  expect(c.route.docs).toEqual([]);
  const url='/documents/picking/'+c.task;
  expect(await (await request('/documents/picking',{},'storekeeper')).text()).toContain(url);
  expect(await (await request(url,{},'storekeeper')).text()).toContain('Ожидает подтверждения');
  const before=await (await request(url+'/print',{},'storekeeper')).text();
  expect(before).toContain('data-testid="print-picking"');
  expect(before).toContain('Подпись');
  expect(before).not.toContain('contentEditable');
  expect(before).not.toContain('Цена');
  // Доступ к разделу проверяется до поиска документа, в том числе для существующего задания.
  expect((await request(url+'/print',{},'mechanic')).status).toBe(403);
  expect((await move('manager')).status).toBe(403);
  expect((await move('admin',false)).status).toBe(409);
  expect((await move('storekeeper',false)).status).toBe(409);
  expect((await move('storekeeper')).status).toBe(200);
  expect((await card('manager')).step).toBe(13);
  const completed=await (await request(url+'/print')).text();
  expect(completed).toContain('Комплектация подтверждена электронно');
  expect(completed).not.toContain('contentEditable');
  expect(await (await request(url)).text()).toContain('Комплектацию подтвердил');
});

test('Администратор подтверждает K3 из карточки без обязательного фото',async()=>{
  expect((await move('manager')).status).toBe(200);
  const admin = await card('admin');
  const url='/documents/picking/'+admin.task;
  expect(await (await request(url,{},'admin')).text()).toContain('id="picking-confirm"');
  expect(await (await request(url,{},'manager')).text()).not.toContain('id="picking-confirm"');
  expect(admin.route.current.nodes).toContain('K3');
  expect(admin.route.next).toEqual((await card('storekeeper')).route.next);
  expect((await move('admin')).status).toBe(200);
  expect((await card('admin')).step).toBe(13);
  const completed=await (await request(url,{},'admin')).text();
  expect(completed).toContain('Комплектацию подтвердил администратор');
  expect(completed).not.toContain('id="picking-confirm"');
  expect((await pool.query(`select id from audit_log where entity_id=$1 and role='admin'
    and comment='Администратор подтвердил комплектацию K3.'`,[id])).rowCount).toBeGreaterThan(0);
  expect(await (await request('/documents/picking/'+admin.task+'/print',{},'admin')).text())
    .toContain('Комплектация подтверждена электронно');
});

test('K3 принимает фотографию и отклоняет текст',async()=>{
  expect((await move('admin')).status).toBe(200);
  expect((await move('storekeeper',true,{filename:'fake.png',content:'dGVzdA=='})).status).toBe(400);
  const content='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  expect((await move('storekeeper',true,{filename:'photo.png',content})).status).toBe(200);
  const html=await (await request('/documents/picking/'+(await card('manager')).task)).text();
  const link=html.match(/href="(\/lines\/step\/evidence\/[^"]+)"/)![1]!;
  expect(Buffer.from(await (await request(link,{},'manager')).arrayBuffer()).toString('base64')).toBe(content);
});
