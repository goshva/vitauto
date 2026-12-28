import { beforeAll,expect,test } from 'bun:test';
import { request } from '../helpers/request.ts';
import { pool } from '../../src/db.ts';
import { catalogs } from '../../src/directory-spec.ts';
import { seedRefs } from '../../db/seed.ts';

beforeAll(async()=>{
  await seedRefs();
  await pool.query(`insert into app_user(id,login,password_hash,full_name,role)
    values ('11111111-aaaa-1111-1111-111111111105','test-municipality','disabled','Тестовый клиент','municipality')
    on conflict(id) do nothing`);
});

const get = (kind:string,role='admin') => request('/directories?kind='+kind,{},role);
const add = (kind:string,values:Record<string,string>,role='admin') =>
  request('/directories?kind='+kind,{method:'POST',body:new URLSearchParams(values)},role);

test('Контакты и договоры заказчика сохраняются вместе, неверный срок отменяет все изменения',async()=>{
  const name='Заказчик '+crypto.randomUUID();
  const contacts=[{position:'Директор',fio:'Иван Иванов'},{position:'Главный механик',fio:'Пётр Петров'}];
  const base={name:'Договор',contract_date:'2026-01-01',valid_until:'2026-12-31',amount:'1299,55',ikz:'0005',active:true};
  const contracts=[base,{...base,name:'Второй',active:false}];
  const created=await add('customers',{name,bik:'001234567',customerDetails:JSON.stringify({contacts,contracts})});
  expect(created.status).toBe(303);
  const id=new URL(created.headers.get('location')!,'http://localhost').searchParams.get('added')!;
  try {
    const customer=async()=> (await pool.query('select name,contacts,bik,version from counterparty where id=$1',[id])).rows[0];
    const current=await customer();
    expect(current).toMatchObject({name,contacts,bik:'001234567'});
    expect((await pool.query('select amount::text,ikz,inactive from contract where counterparty_id=$1 order by inactive',[id])).rows)
      .toEqual([false,true].map(inactive=>({amount:'1299.55',ikz:'0005',inactive})));
    const invalid=await add('customers&edit='+id,{name:'Изменено',version:String(current.version),
      customerDetails:JSON.stringify({contacts:[],contracts:[{...base,valid_until:'2025-01-01'}]})});
    expect(invalid.status).toBe(400);
    expect(await customer()).toEqual(current);
  } finally {
    await pool.query('delete from contract where counterparty_id=$1',[id]);
    await pool.query('delete from counterparty where id=$1',[id]);
  }
});

test('Справочники доступны по ролям и не пересекаются с закрытыми данными',async()=>{
  for (const role of ['mechanic','storekeeper','municipality']) {
    expect((await get('customers',role)).status).toBe(403);
    expect((await add('customers',{name:'Нет доступа'},role)).status).toBe(403);
  }
  expect((await get('employees','manager')).status).toBe(403);
  expect((await add('employees',{full_name:'Тест'},'manager')).status).toBe(403);
  expect((await get('app_user')).status).toBe(404);
  expect((await add('customers',{name:'  '})).status).toBe(400);
  expect((await add('contracts',{name:'Тест',counterparty_id:'66666666-6666-6666-6666-666666666604'})).status).toBe(400);
});

test('Записи всех справочников, привязка договора и поиск клиента',async()=>{
  await seedRefs();
  const ids: Record<string,string> = {};
  try {
    const name = 'Заказчик '+crypto.randomUUID().slice(0,8);
    const fields: Record<string,Record<string,string>> = {
      employees:{full_name:'Иван Иванов',role:'manager',login:'test-'+crypto.randomUUID(),initialPassword:crypto.randomUUID()},
      fleet:{plate:'А001АА77',mileage:'44',year:'2021'},nomenclature:{kind:'good',article:'TEST'},
      contracts:{contract_date:'2026-12-01'},
    };
    for (const d of [...catalogs].sort((a,b)=>Number(a.fields.some(f=>f.ref&&f.required))-Number(b.fields.some(f=>f.ref&&f.required)))) {
      const role=d.admin?'admin':'manager';
      const values:Record<string,string> = {name,code:crypto.randomUUID().slice(0,8),...fields[d.key]};
      for (const f of d.fields) if (f.ref && f.required) values[f.key]=ids[f.ref]!;
      const created=await add(d.key,values,role);
      expect(created.status,d.key).toBe(303);
      const url = created.headers.get('location')!;
      ids[d.key]=new URL(url,'http://localhost').searchParams.get('added')!;
      const result=await request(url,{},role);
      expect(result.status,d.key).toBe(200);
      expect(await result.text(),d.key).toContain('Запись добавлена');
    }
    const found=await get('customers&q='+encodeURIComponent(name.toUpperCase()),'manager');
    expect(await found.text()).toContain(name);
    const order=await request('/ui/lines/paste-form',{},'manager');
    const html=await order.text();
    expect(html).toContain(ids.customers!);
    expect(html).toContain(ids.contracts!);
    expect((await pool.query('select * from audit_log where entity_id=$1',[ids.customers])).rowCount).toBe(1);
    for (const d of catalogs) {
      const id=ids[d.key]!;
      const kind=d.key+'&edit='+id;
      const field=d.fields[0]!.key;
      const value=crypto.randomUUID().slice(0,8);
      expect((await get(kind)).status,d.key).toBe(200);
      expect((await add(kind,{version:'1',[field]:value},'manager')).status,d.key).toBe(403);
      expect((await add(kind,{version:'1',[field]:value,...(d.key==='fleet'?{plate:'Б222ББ77'}:{})})).status,d.key).toBe(303);
      expect((await add(kind,{version:'1',enabled:'false'})).status,d.key).toBe(409);
      expect((await add(kind,{version:'2',enabled:'false'})).status,d.key).toBe(303);
      if (!d.admin) expect(await (await get(d.key+'&q='+value,'manager')).text()).toContain('По вашему запросу ничего не найдено');
      expect((await add(kind,{version:'3',enabled:'true'})).status,d.key).toBe(303);
      const logs=await pool.query("select details from audit_log where entity_id=$1 and action='update'",[id]);
      expect(logs.rowCount,d.key).toBe(3);
      expect(logs.rows.some(l=>l.details.after[field]===value)).toBe(true);
      if (d.key==='fleet') expect(logs.rows[0].details.after.plate).toBe('Б222ББ77');
    }
  } finally {
    // Отдельные тесты рассчитывают число машин и выбирают первую норму ТО.
    for (const key of Object.keys(ids).reverse()) {
      const table=catalogs.find(d=>d.key===key)!.table;
      if(key==='employees') await pool.query('delete from app_user where employee_id=$1',[ids[key]]);
      if (key==='fleet' || key==='client-cars') await pool.query('delete from car_attribute where car_id=$1',[ids[key]]);
      await pool.query('delete from '+table+' where id=$1',[ids[key]]);
    }
  }
},60000);
