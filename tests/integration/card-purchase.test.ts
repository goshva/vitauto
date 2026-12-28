import { beforeEach,expect,test } from 'bun:test';
import { request } from '../helpers/request.ts';
import { resetTo,seedRefs } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';

const id='b0000000-0000-0000-0000-000000000001';
const card=async(role='manager')=>await (await request('/ui/lines/'+id+'/card',{},role)).json() as any;
const post=(path:string,data:object,role='manager')=>request(path,{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(data)},role);
const move=(c:any,role='manager')=>post('/lines/step',{dir:'next',confirmed:true,
  line:{id,version:c.version,step:c.step,process:c.process}},role);
beforeEach(async()=>{
  await seedRefs();
  await resetTo('happy');
  await pool.query("update customer_order set author_id='11111111-aaaa-1111-1111-111111111102' where number='TEST-HAPPY-001'");
  await pool.query('update line set process_step=3 where id=$1',[id]);
});

test('M4 показывает поставщика и стоимость строки, отличая отсутствие цены от нуля',async()=>{
  await pool.query("update line set process_step=4,status='ordered',quantity=2,cost_price=123.45 where id=$1",[id]);
  const {purchase:p}=await card();
  expect(p.supplierName).toBe(p.suppliers.find((s:any)=>s.id===p.selected).name);
  expect(Number(p.costPrice)).toBe(123.45);
  expect(Number(p.costSum)).toBe(246.9);
  await pool.query('update line set cost_price=null,supplier_id=null where id=$1',[id]);
  expect((await card()).purchase).toMatchObject({supplierName:null,costPrice:null,costSum:null});
});

test('Постоянная ссылка открывает карточку в актуальном заказе после смены шага',async()=>{
  const get=(path:string)=>request(path,{headers:{accept:'text/html'}},'manager');
  const link='/line?card='+id;
  const target=(await get(link)).headers.get('location')!;
  expect(target).toContain('/lines?view=sales&tasks=all&orderKey=');
  expect(target).toEndWith('&card='+id);
  const page=await (await get(target)).text();
  expect(page).toContain('data-copy-card');
  expect(page).toContain('data-testid="row-'+id+'"');
  await pool.query("update line set process_step=4,status='ordered' where id=$1",[id]);
  expect((await get(link)).headers.get('location')).toBe(target);
  expect((await card()).step).toBe(4);
});

test('Закупка детали для служебной машины сохраняет привязку машины и сотрудника',async()=>{
  const carId=crypto.randomUUID(), employee=crypto.randomUUID();
  await pool.query("insert into employee(id,full_name,role) values($1,'Ответственный','manager')",[employee]);
  try {
    await pool.query("insert into car(id,name,employee_id) values($1,'Служебное авто',$2)",[carId,employee]);
    const before=await card();
    expect(before.cars.some((v:{id:string})=>v.id===carId)).toBe(true);
    expect((await post('/ui/lines/'+id+'/car',{carId,version:before.version,confirmed:true})).status).toBe(200);
    expect((await move(await card())).status).toBe(200);
    const b=await card();
    const result=await post('/supplier-orders',{lineId:id,supplierId:b.purchase.selected,cardVersion:b.version,confirmed:true});
    expect(result.status).toBe(201);
    expect((await card()).purchase.number).toMatch(/^ЗП-/);
    expect((await pool.query('select c.id,c.employee_id from line l join car c on c.id=l.car_id where l.id=$1',[id])).rows[0])
      .toEqual({id:carId,employee_id:employee});
  } finally {
    await pool.query('update line set car_id=null where car_id=$1',[carId]);
    await pool.query('delete from car where id=$1',[carId]);
    await pool.query('delete from employee where id=$1',[employee]);
  }
});

for (const role of ['manager','admin']) test('Закупка из карточки без отметок — '+role,async()=>{
  const a=await card(role);
  expect(a.route.next.nodes).toEqual(['M4']);
  expect((await move(a,role)).status).toBe(200);
  const b=await card(role);
  expect(b.step).toBe(4);
  expect(b.purchase.selected).toBe('66666666-6666-6666-6666-666666666604');
  expect(b.purchase.suppliers.some((s:any)=>s.id===b.purchase.selected)).toBe(true);
  expect((await card('storekeeper')).purchase).toBeNull();
  expect((await move(b,role)).status).toBe(409);
  const data={lineId:id,supplierId:b.purchase.selected,cardVersion:b.version,confirmed:true};
  const buy=(extra:object={},actor=role)=>post('/supplier-orders',{...data,...extra},actor);
  expect((await buy({},'storekeeper')).status).toBe(403);
  expect((await buy({confirmed:false})).status).toBe(400);
  expect((await buy({cardVersion:a.version})).status).toBe(409);
  expect((await buy({supplierId:id})).status).toBe(409);
  const responses=await Promise.all([buy(),buy()]);
  expect(responses.map(r=>r.status).sort()).toEqual([201,409]);
  const c=await card(role);
  expect(c.step).toBe(4);
  expect(c.purchase.number).toMatch(/^ЗП-/);
  expect(c.purchase.suppliers).toBeUndefined();
  expect((await move(c,role)).status).toBe(200);
  expect((await card(role)).step).toBe(5);
  expect((await move(await card(),'manager')).status).toBe(403);
});

test('M2 · менеджер связывает строку с каталогом до перехода на M4',async()=>{
  const {rows:[item]}=await pool.query('select nomenclature_id from line where id=$1',[id]);
  await pool.query("update line set nomenclature_id=null,process_id='cancel_supplier' where id=$1",[id]);
  const a=await card();
  expect(a.catalog.article).toBe('FLT-OIL-001');
  expect(a.catalog.linked).toBeFalsy();
  expect((await card('storekeeper')).catalog).toBeNull();
  expect((await move(a)).status).toBe(409);
  const bind=(extra:object={},role='manager')=>post('/ui/lines/'+id+'/catalog',
    {version:a.version,confirmed:true,nomenclatureId:item.nomenclature_id,...extra},role);
  expect((await bind({},'storekeeper')).status).toBe(403);
  expect((await bind({confirmed:false})).status).toBe(400);
  expect((await bind({nomenclatureId:id})).status).toBe(409);
  expect((await bind()).status).toBe(200);
  expect((await bind()).status).toBe(409);
  const b=await card();
  expect(b.catalog.linkedArticle).toBe(a.catalog.article);
  expect(b.catalog.name).toBe(a.catalog.name);
  expect(b.step).toBe(3);
  expect(b.route.blocks).toEqual([]);
  expect((await bind({version:b.version},'admin')).status).toBe(409);
  expect((await move(b)).status).toBe(200);
  const c=await card();
  expect(c.step).toBe(4);
  expect(c.catalog).toBeNull();
  expect((await pool.query('select supplier_order_id from line where id=$1',[id])).rows[0].supplier_order_id).toBeNull();
});
