import { expect, test } from 'bun:test';
import { utils, write } from '@e965/xlsx';
import { request } from '../helpers/request.ts';
import { pool } from '../../src/db.ts';
import { seedRefs, seedExtra } from '../../db/seed.ts';
import { readOrder } from '../../src/import-excel.ts';

function workbook(ext: 'xls' | 'xlsx', invalid = false) {
  const book = utils.book_new();
  const sheet = utils.aoa_to_sheet([
    ['Артикул (ФАКТ)', 'Наименование (ФАКТ)', 'Кол-во (ФАКТ)', 'Ед. изм. (ФАКТ)', '№ заказа', 'Машина ГРЗ (ФАКТ)', 'Территория (ФАКТ)'],
    ['FLT-OIL-001', 'Фильтр от клиента', 2, 'шт', 'XLS-TEST', 'А123ВС77','Москва'],
    ['000123', 'Вторая деталь', invalid ? 1.234 : 1.5, 'шт', 'XLS-TEST'],
  ]);
  utils.book_append_sheet(book, sheet, 'Детали');
  return new File([write(book, {type:'array', bookType:ext})], 'заказ.'+ext);
}

test('Excel сохраняет артикул и дробное количество, не округляет ошибочные значения', async () => {
  const response = await request('/ui/lines/template?format=xlsx');
  const template = new File([await response.arrayBuffer()], 'template.xlsx');
  expect((await readOrder(template,'')).rows).toMatchObject([
    {name:'Фильтр масла двигателя', article:'FLT-OIL-001'},
    {name:'Колодки передние, комплект', article:'КЛ-000742'},
  ]);
  for (const ext of ['xls','xlsx'] as const) {
    const parsed = await readOrder(workbook(ext), '');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[1]?.article).toBe('000123');
    expect(parsed.rows[1]?.quantity).toBe('1.5');
  }
  expect((await readOrder(workbook('xlsx',true), '')).errors).toHaveLength(1);
  expect((await readOrder(workbook('xlsx'), 'Вставка')).errors).toHaveLength(1);
});

test('Один заказ, две отдельные строки M2, привязка с сохранением ФАКТ', async () => {
  await seedRefs();
  await seedExtra.clear();
  const customer = '66666666-6666-6666-6666-666666666602';
  const {rows:[selected]} = await pool.query(`insert into contract(name,counterparty_id,kind)
    values ('Договор для импорта',$1,'customer') returning id`,[customer]);
  const upload = (invalid: boolean, contract = selected.id) => {
    const body = new FormData();
    body.append('workbook', workbook('xlsx', invalid));
    body.append('customerId',customer);
    if (contract) body.append('contractId',contract);
    return request('/ui/lines/paste',{method:'POST',body,headers:{'HX-Request':'true'}},'manager');
  };
  const lines = async () => (await pool.query(`select l.*, f.fact_name, f.fact_article, f.vehicle_plate from line l
    join line_fact f on f.id=l.id where f.client_order_number='XLS-TEST' order by f.fact_article desc`)).rows;
  expect((await upload(true)).status).toBe(400);
  expect((await upload(false,'')).status).toBe(400);
  expect((await upload(false,'ee000000-0000-0000-0000-000000000003')).status).toBe(400);
  await pool.query('update contract set inactive=true where id=$1',[selected.id]);
  expect((await upload(false)).status).toBe(400);
  await pool.query('update contract set inactive=false where id=$1',[selected.id]);
  expect(await lines()).toHaveLength(0);
  const response = await upload(false);
  expect(response.status).toBe(200);
  const url = response.headers.get('HX-Redirect')!;
  expect(url).toContain('/lines?');
  const rows = await lines();
  expect(rows).toHaveLength(2);
  expect(rows[0].customer_order_id).toBe(rows[1].customer_order_id);
  for (const row of rows) expect(row).toMatchObject({customer_id:customer, contract_id:selected.id});
  const header = await pool.query('select counterparty_id,contract_id from customer_order where id=$1',[rows[0].customer_order_id]);
  expect(header.rows[0]).toEqual({counterparty_id:customer,contract_id:selected.id});
  expect(rows[0]).toMatchObject({process_id:'happy',process_step:3,nomenclature_id:null,
    vehicle_plate:'А123ВС77',territory:'Москва',fact_article:'FLT-OIL-001'});
  for (const role of ['manager','admin','storekeeper','mechanic']) {
    const html = await (await request(url,{headers:{accept:'text/html'}},role)).text();
    expect((html.match(/class="catalog-picker"/g) ?? []).length).toBe(['manager','admin'].includes(role) ? 2 : 0);
  }
  const card = async (role:string) => {
    const response=await request('/ui/lines/'+rows[0].id+'/card',{},role);
    expect(response.status).toBe(200);
    return await response.json() as {comparison:{client:string[],internal:(string|null)[]}};
  };
  expect((await card('admin')).comparison).toEqual({client:['FLT-OIL-001','Фильтр от клиента'],internal:[null,null]});
  const lookup = (q:string) => request('/ui/unidentified/parts?q='+encodeURIComponent(q),{},'manager').then(r=>r.json()) as Promise<{id:string}[]>;
  expect(await lookup('FL')).toEqual([]);
  expect((await lookup('фил')).length).toBeGreaterThan(0);
  const part = (await lookup('FLT-OIL-001'))[0]!;
  const bind = (role:string) => request('/ui/lines/'+rows[0].id+'/catalog',{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify({version:rows[0].version,nomenclatureId:part.id,confirmed:true})},role);
  expect((await bind('storekeeper')).status).toBe(403);
  expect((await bind('admin')).status).toBe(200);
  const after = await lines();
  expect(after[0]).toMatchObject({nomenclature_id:part.id,fact_name:'Фильтр от клиента',fact_article:'FLT-OIL-001'});
  expect(after[1].nomenclature_id).toBeNull();
  const linked=(await card('manager')).comparison;
  expect(linked.client).toEqual(['FLT-OIL-001','Фильтр от клиента']);
  expect(linked.internal[1]).toBeTruthy();
  await pool.query("update line_fact set fact_article='000747' where id=$1",[rows[0].id]);
  const filtered=await request('/lines?view=sales&tasks=all&article=000747',{headers:{accept:'text/html'}},'admin');
  expect(await filtered.text()).toContain(rows[0].id);
  const print=async (status:string,kind:string)=>{
    await pool.query("update line set status=$2 where id=$1",[rows[0].id,status]);
    return (await request('/print/'+kind,{},'admin')).text();
  };
  const sheet=await print('ready_to_ship','shipment_sheet');
  expect(sheet).toContain('000747');
  expect(sheet).toContain('Фильтр от клиента');
  const assembly=await print('assembly','assembly_sheet');
  expect(assembly).not.toContain('000747');
  expect(assembly).toContain(linked.internal[1]!);
},30000);
