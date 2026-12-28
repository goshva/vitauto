import {test,expect} from 'bun:test';
import {request} from '../helpers/request';
import {pool} from '../../src/db';
import {resetTo,seedRefs} from '../../db/seed';

test('Один сотрудник — один автомобиль, передача освобождает прежнего сотрудника',async()=>{
  await seedRefs();
  const cars=[crypto.randomUUID(),crypto.randomUUID()];
  const people=[crypto.randomUUID(),crypto.randomUUID()];
  const assign=(id:string,employee:string,version='1',role='manager')=>request('/ui/fleet/assign',
    {method:'POST',body:new URLSearchParams({id,employee,version})},role);
  try {
    for(const id of cars) await pool.query("insert into car(id,name) values($1,'Авто')",[id]);
    for(const id of people) await pool.query("insert into employee(id,full_name,role) values($1,'Сотрудник','manager')",[id]);
    expect((await assign(cars[0]!,people[0]!,'1','storekeeper')).status).toBe(403);
    expect((await assign(cars[0]!,people[0]!)).status).toBe(303);
    expect((await assign(cars[1]!,people[0]!)).status).toBe(409);
    expect((await assign(cars[0]!,people[1]!)).status).toBe(409);
    expect((await assign(cars[0]!,people[1]!,'2')).status).toBe(303);
    expect((await assign(cars[1]!,people[0]!)).status).toBe(303);
    const fleet=await (await request('/directories?kind=fleet&view=company&q='+encodeURIComponent('Сотрудник'))).text();
    expect(fleet).toContain('dir-'+cars[0]);
    expect(fleet).toContain('dir-'+cars[1]);
    expect((await assign(cars[1]!,'release','2')).status).toBe(303);
    expect((await pool.query('select employee_id from car where id=$1',[cars[0]])).rows[0].employee_id).toBe(people[1]);
  } finally {
    await pool.query('delete from car where id=any($1)',[cars]);
    await pool.query('delete from employee where id=any($1)',[people]);
  }
});

test('Автомобили клиента разделены по владельцу, привязка заполняет марку, модель и VIN',async()=>{
  await seedRefs();
  await resetTo('happy');
  const id='b0000000-0000-0000-0000-000000000001';
  const path='/ui/lines/'+id;
  const {rows:[line]}=await pool.query('select customer_id,version,car_id from line where id=$1',[id]);
  const other=crypto.randomUUID();
  const cars:string[]=[];
  try {
    await pool.query("insert into counterparty(id,name,is_customer) values($1,'Другой заказчик',true)",[other]);
    for(const customer_id of [line.customer_id,other]) {
      const r=await request('/directories?kind=client-cars',{method:'POST',body:new URLSearchParams({
        name:'Клиентская машина',customer_id,plate:'Н345АН77',brand:'ГАЗ',model:'Соболь',vin:'XTC12345678901234'
      })},'manager');
      expect(r.status).toBe(303);
      cars.push(new URL(r.headers.get('location')!,'http://localhost').searchParams.get('added')!);
    }
    const fleet=await (await request('/directories?kind=fleet&q='+encodeURIComponent('Другой заказчик'))).text();
    expect(fleet).toContain('dir-'+cars[1]);
    expect(fleet).not.toContain('dir-'+cars[0]);
    expect(fleet).toContain('kind=client-cars&amp;edit='+cars[1]);
    const card=async()=>await (await request(path+'/card',{},'manager')).json() as any;
    const services=await request(path+'/services',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({version:line.version,serviceIds:['ed000000-0000-0000-0000-000000000001']})},'manager');
    expect(services.status).toBe(200);
    const before=await card();
    expect(before.cars.map((v:any)=>v.id)).toContain(cars[0]);
    expect(before.cars.map((v:any)=>v.id)).not.toContain(cars[1]);
    const bind=(carId:string)=>request(path+'/car',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({carId,confirmed:true,version:before.version})},'manager');
    expect((await bind(cars[1]!)).status).toBe(409);
    expect((await bind(cars[0]!)).status).toBe(200);
    const after=await card();
    expect(['brand_fact','model_fact','vin_fact'].map(k=>after.cells.find((cell:any)=>cell.id===k).value))
      .toEqual(['ГАЗ','Соболь','XTC12345678901234']);
  } finally {
    await pool.query('update line set car_id=$2 where id=$1',[id,line.car_id]);
    await pool.query('delete from car_attribute where car_id=any($1)',[cars]);
    await pool.query('delete from car where id=any($1)',[cars]);
    await pool.query('delete from counterparty where id=$1',[other]);
  }
});
