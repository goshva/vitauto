import { test,expect,beforeEach } from 'bun:test';
import { seedRefs,resetTo } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';
import { request } from '../helpers/request.ts';

const id='b0000000-0000-0000-0000-000000000005';
const base='/ui/lines/'+id;
const card=async(role='admin')=>{
  const res=await request(base+'/card',{},role);
  expect(res.status).toBe(200);
  return await res.json() as any;
};
const post=(role:string,body:object,path=base+'/virtual-buy')=>request(path,{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({confirmed:true,...body}),
},role);
const tasks=async(role:string)=> {
  const r=await request('/lines?tasks=mine',{headers:{accept:'text/html'}},role);
  expect(r.status).toBe(200);
  return (await r.text()).includes('data-testid="row-'+id+'"');
};
const attachment={filename:'check.pdf',content:Buffer.from('%PDF-1.4\n%%EOF').toString('base64')};

beforeEach(async()=>{
  await seedRefs();
  await resetTo('virtual_buy');
  await pool.query("update line set process_step=4,status='ordered' where id=$1",[id]);
});

test('M13 — ВиртПоставка в карточке, проверка заполнения и проведение без предложения и файла',async()=>{
  await pool.query('update line set supplier_id=null,supplier_offer_id=null,cost_price=null,quantity=2 where id=$1',[id]);
  const {version,virtualBuy}=await card('manager');
  const supplier=virtualBuy.suppliers[0];
  expect(supplier).toMatchObject({name:'ВиртПоставка',virtual:true});
  const offers=await (await request(base+'/offers',{},'admin')).json() as any;
  expect(offers.suppliers.some((s:any)=>s.id===supplier.id)).toBe(false);
  expect(virtualBuy.supplier_id).toBeNull();
  expect((await post('manager',{version,decision:'submit'})).status).toBe(409);
  const purchase={supplierId:supplier.id,price:'125,50'};
  expect((await post('manager',{version,decision:'submit',purchase})).status).toBe(200);
  const sent=await card();
  expect(sent.virtualBuy.supplier).toBe('ВиртПоставка');
  expect(Number(sent.virtualBuy.total)).toBe(251);
  expect((await card('manager')).virtualBuy.suppliers).toBeUndefined();
  expect((await post('admin',{version:sent.version,decision:'approve'})).status).toBe(200);
  expect((await card()).virtualBuy.status).toBe('paid');
});

test('Администратор заполняет неполную закупку M13 непосредственно при проведении',async()=>{
  const start=await card();
  expect((await post('manager',{version:start.version,decision:'submit'})).status).toBe(200);
  await pool.query('update line set supplier_id=null,supplier_offer_id=null,cost_price=null,quantity=2 where id=$1',[id]);
  const {version,virtualBuy}=await card();
  const supplierId=virtualBuy.suppliers[0].id;
  const approve=(price:string,selected=supplierId)=>post('admin',{version,decision:'approve',purchase:{supplierId:selected,price}});
  expect((await approve('0')).status).toBe(400);
  expect((await approve('100',crypto.randomUUID())).status).toBe(409);
  expect((await card()).virtualBuy.supplier).toBeNull();
  expect((await approve('800')).status).toBe(200);
  const done=await card();
  expect(done.virtualBuy).toMatchObject({supplier:'ВиртПоставка',status:'paid',file:null,process_step:5});
  expect(Number(done.virtualBuy.total)).toBe(1600);
  expect(done.supplierOrder).toBeFalsy();
  expect((await approve('900')).status).toBe(409);
});

test('M13 → A3 без файла — только администратор, с записью в истории',async()=>{
  const {version}=await card();
  const approve={version,decision:'approve'};
  expect((await post('manager',approve)).status).toBe(403);
  expect((await post('admin',approve)).status).toBe(200);
  expect((await post('admin',approve)).status).toBe(409);
  const done=await card();
  expect(done.step).toBe(5);
  expect(done.virtualBuy.status).toBe('paid');
  expect(done.virtualBuy.file).toBeNull();
  expect((await pool.query("select 1 from step_evidence where line_id=$1 and process_step=5",[id])).rowCount).toBe(0);
  const log=await pool.query(`select details from audit_log where entity_id=$1 and field='process_step'
    and details->>'decision'='approve' and at >= (select created_at from line where id=$1)`,[id]);
  expect(log.rows.map(r=>r.details)).toEqual([expect.objectContaining({fromStatus:'ordered',toStatus:'paid',evidence:[]})]);
});

test('M13 → A3 с чеком администратора, без заказа поставщику',async()=>{
  const {version,virtualBuy,supplierOrder}=await card();
  expect(virtualBuy.admin).toBe(true);
  expect(Number(virtualBuy.total)).toBe(850);
  expect(supplierOrder).toBeFalsy();
  const approve={version,decision:'approve',attachment,comment:'Проверено'};
  expect((await post('manager',approve)).status).toBe(403);
  expect((await post('admin',{...approve,attachment:{...attachment,content:'YWJj'}})).status).toBe(400);
  expect((await post('admin',{dir:'next',line:{id,version,process:'virtual_buy',step:4}},'/lines/step')).status).toBe(409);
  expect((await post('admin',approve)).status).toBe(200);
  expect((await post('admin',approve)).status).toBe(409);
  const done=await card();
  expect(done.step).toBe(5);
  expect(done.virtualBuy.status).toBe('paid');
  const file='/lines/step/evidence/'+done.virtualBuy.file;
  expect(await (await request(file)).text()).toBe('%PDF-1.4\n%%EOF');
  expect((await request(file,{},'manager')).status).toBe(404);
  expect(await tasks('admin')).toBe(false);
  expect((await pool.query("select 1 from step_evidence where line_id=$1 and process_step=5",[id])).rowCount).toBe(1);
  expect((await pool.query("select 1 from audit_log where entity_id=$1 and field='process_step' and details->'evidence'->>0=$2",[id,done.virtualBuy.file])).rowCount).toBe(1);
});

test('M13 — передача, возврат с причиной и повторная передача',async()=>{
  const decide=async(role:string,decision:string,comment='')=>post(role,{
    version:(await card(role)).version,decision,comment,attachment:decision==='approve'?attachment:undefined,
  });
  expect(await tasks('manager')).toBe(true);
  expect((await decide('manager','submit')).status).toBe(200);
  expect(await tasks('manager')).toBe(false);
  expect(await tasks('admin')).toBe(true);
  expect((await decide('admin','return')).status).toBe(400);
  expect((await decide('admin','return','Уточните цену')).status).toBe(200);
  expect((await card('manager')).virtualBuy.comment).toBe('Уточните цену');
  expect(await tasks('manager')).toBe(true);
  expect(await tasks('admin')).toBe(false);
  expect((await decide('admin','approve')).status).toBe(409);
  expect((await decide('manager','submit')).status).toBe(200);
  expect((await decide('admin','approve')).status).toBe(200);
});

test('M13 с заказом поставщику — администратор дополняет только пустую цену строки', async () => {
  const {rows:[order]} = await pool.query(`insert into supplier_order
    (number,date,status,operation,counterparty_id,customer_order_id,organization_id,total)
    select 'M13-'||left(gen_random_uuid()::text,8),now(),'confirmed','purchase',l.supplier_id,
           l.customer_order_id,o.organization_id,900
    from line l join customer_order o on o.id=l.customer_order_id where l.id=$1
    returning id,counterparty_id`,[id]);
  try {
    await pool.query('update line set supplier_order_id=$2,quantity=1,cost_price=null where id=$1',[id,order.id]);
    const {version,virtualBuy}=await card();
    expect(virtualBuy.missingLinkedPrice).toBe(true);
    expect(virtualBuy.suppliers).toBeUndefined();
    expect((await card('manager')).virtualBuy.missingLinkedPrice).toBe(false);
    const purchase={supplierId:order.counterparty_id,price:'900,00'};
    expect((await post('manager',{version,decision:'submit',purchase})).status).toBe(409);
    expect((await post('admin',{version,decision:'approve',purchase:{...purchase,supplierId:crypto.randomUUID()}})).status).toBe(409);
    await pool.query('update line set cost_price=800 where id=$1',[id]);
    expect((await post('admin',{version,decision:'approve',purchase})).status).toBe(409);
    await pool.query('update line set cost_price=null where id=$1',[id]);
    expect((await post('admin',{version,decision:'approve',purchase})).status).toBe(200);
    expect((await card()).virtualBuy).toMatchObject({supplier_order_id:order.id,supplier_id:order.counterparty_id,
      process_step:5,status:'paid',cost_price:'900.00',missingLinkedPrice:false});
  } finally {
    await pool.query('update line set supplier_order_id=null where id=$1',[id]);
    await pool.query('delete from supplier_order where id=$1',[order.id]);
  }
});
