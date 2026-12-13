import { beforeEach, expect, test } from 'bun:test';
import { request, USERS } from '../helpers/request.ts';
import { seedRefs, resetTo } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';
import { STATUSES } from '../../src/domain/status.ts';
import { sourceFields } from '../../src/domain/manual-line-fields.ts';

const id = 'b0000000-0000-0000-0000-000000000001';
const row = async () => (await pool.query('select * from line where id=$1',[id])).rows[0];
const patch = (field:string, value:unknown, version?:number, confirmed=true, role='admin') =>
  request('/lines/'+id, {method:'PATCH',headers:{'content-type':'application/json',
    ...(version == null ? {} : {'if-match':String(version)})},
    body:JSON.stringify({field,value,confirmed})},role);
beforeEach(async () => { await seedRefs(); await resetTo('happy'); });

test('Все статусы доступны администратору. Статус сохраняется, автор и значения попадают в журнал', async () => {
  for (const status of STATUSES) {
    await pool.query('update line set status=$1,signed_original=true where id=$2',[status,id]);
    const old = await row();
    const card = await (await request('/ui/lines/'+id+'/card')).json() as {cells:Array<{field:string|null}>};
    expect(new Set(card.cells.map(c=>c.field).filter(Boolean))).toEqual(sourceFields);
    const value = 'Исправлено '+status;
    expect((await patch('comment',value,old.version)).status).toBe(200);
    expect((await row()).status).toBe(status);
    const audit = (await pool.query(`select * from audit_log where entity='line' and entity_id=$1
      and field='comment' and new_value=$2 order by at desc limit 1`,[id,value])).rows[0];
    expect(audit.user_id).toBe(USERS.admin);
    expect(audit.old_value).toBe(old.comment);
    expect(audit.details.confirmed).toBe(true);
    expect(audit.details.versionAfter).toBe(old.version+1);
  }
});

test('Отказ без подтверждения, при конфликте, другой роли и попытке исправить расчёт', async () => {
  await pool.query("update line set status='shipped' where id=$1",[id]);
  const old=await row();
  expect((await patch('quantity',4,old.version,false)).status).toBe(409);
  expect((await patch('quantity',4)).status).toBe(428);
  expect((await patch('quantity',4,old.version-1)).status).toBe(409);
  expect((await patch('quantity',4,old.version,true,'manager')).status).toBe(409);
  expect((await patch('fact_name','замена',old.version,true,'manager')).status).toBe(403);
  for (const field of ['sale_sum','status','stock_qty','__proto__']) {
    expect((await patch(field,4,old.version)).status).toBe(400);
  }
  expect(await row()).toEqual(old);
});

test('Исправление заявки, даты, подписи и цены закрытой строки', async () => {
  await pool.query("update line set status='closed',rrc=200 where id=$1",[id]);
  const values = {
    fact_name:'Фильтр', order_date:'18.06.2026', signed_original:true, quantity:3,
    client_order_number:'К-120', internal_order_number:'В-120', vehicle_plate:'А123ВС77',
    fact_article:'FLT-01', fact_qty:'3', fact_unit:'шт', comment:'Заменить',
    comment2:'Уточнено', urgency:'Срочно', territory:'Москва', norm_hours:1,
    cost_price:120, sale_price:230, rrc:200, coefficient:'1.5',
  };
  expect(new Set(Object.keys(values))).toEqual(sourceFields);
  for (const [field,value] of Object.entries(values)) {
    const res=await patch(field,value,(await row()).version);
    expect(res.status,field).toBe(200);
  }
  expect((await row()).sale_price).toBe('300.00');
  const card=await (await request('/ui/lines/'+id+'/card')).json() as {cells:Array<{field:string;value:unknown}>};
  expect(card.cells.find(c=>c.field==='order_date')?.value).toBe('18.06.2026');
  expect(card.cells.find(c=>c.field==='fact_name')?.value).toBe('Фильтр');
  expect(card.cells.find(c=>c.field==='signed_original')?.value).toBe(true);
});

test('Массовая правка администратора требует подтверждения и фиксирует каждую строку', async () => {
  await pool.query('update line_mark set marked=true where id=$1',[id]);
  const change = (confirmed:boolean) => request('/lines/bulk-field', {
    method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({field:'comment',value:'Проверено',confirmed}),
  });
  const old=await row();
  expect((await change(false)).status).toBe(409);
  expect(await row()).toEqual(old);
  expect((await change(true)).status).toBe(200);
  const audit=await pool.query("select details from audit_log where entity_id=$1 and field='comment' order by at desc limit 1",[id]);
  expect(audit.rows[0].details.confirmed).toBe(true);
});

test('Сбой журнала откатывает исправление, версию и данные заявки', async () => {
  const old=await row();
  const fact=async()=> (await pool.query('select * from line_fact where id=$1',[id])).rows;
  const before=await fact();
  await pool.query("alter table audit_log add constraint admin_correction_test check (new_value <> 'test-fail-audit') not valid");
  try {
    expect((await patch('fact_name','test-fail-audit',old.version)).status).toBe(500);
    expect(await row()).toEqual(old);
    expect(await fact()).toEqual(before);
  } finally { await pool.query('alter table audit_log drop constraint admin_correction_test'); }
});
