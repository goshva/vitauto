import { expect, test } from 'bun:test';
import { utils, write } from '@e965/xlsx';
import { request } from '../helpers/request.ts';
import { pool } from '../../src/db.ts';
import { seedRefs, seedExtra } from '../../db/seed.ts';
import { readOrder } from '../../src/import-excel.ts';
import { parsePasted } from '../../src/import-template.ts';

test('реестр заказчика: колонки ФАКТ сопоставлены с полями заявки и не смешаны с внутренними', () => {
  const pasted = [
    'Срочность (ФАКТ) она же комментарий со стороны заказчика;Машина ГРЗ (ФАКТ);Территория (ФАКТ);Наименование (ФАКТ);Артикул (ФАКТ);кол-во (ФАКТ);ед. изм. (ФАКТ)',
    'Обычная;А575ЕС977;СПАК;Стекло двери JAC JS4;5603100U340003;1;шт',
    'Срочно, просим сегодня;А123ВС777;Москва;Прокладка крышки;PC-004;1 234,00;шт',
  ].join('\r\n');
  const result = parsePasted(pasted);
  expect(result.errors).toEqual([]);
  expect(result.rows).toHaveLength(2);
  expect(result.rows[0]).toMatchObject({
    name:'Стекло двери JAC JS4', article:'5603100U340003', quantity:'1', unit:'шт',
    plate:'А575ЕС977', base:'СПАК', urgent:false, urgencyText:'Обычная',
  });
  expect(result.rows[1]).toMatchObject({
    name:'Прокладка крышки', article:'PC-004', quantity:'1234', unit:'шт',
    plate:'А123ВС777', base:'Москва', urgent:false, urgencyText:'Срочно, просим сегодня',
  });
});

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

test('Excel загружает все позиции заказа длиннее 500 строк', async () => {
  const book = utils.book_new();
  const sheet = utils.aoa_to_sheet([
    ['Наименование (ФАКТ)', 'Кол-во (ФАКТ)'],
    ...Array.from({length:501}, (_,i)=>['Деталь '+(i+1),1]),
  ]);
  utils.book_append_sheet(book, sheet, 'Детали');
  const file = new File([write(book, {type:'array', bookType:'xlsx'})], 'заказ.xlsx');
  expect((await readOrder(file)).rows).toHaveLength(501);
});

test('Excel сохраняет артикул и дробное количество, не округляет ошибочные значения', async () => {
  await seedRefs();
  const response = await request('/ui/lines/template?format=xlsx');
  const template = new File([await response.arrayBuffer()], 'template.xlsx');
  expect((await readOrder(template)).rows).toMatchObject([
    {name:'Фильтр масляный', article:'FLT-OIL-001'},
    {name:'Деталь по описанию клиента', article:'ART-CLIENT-002'},
  ]);
  for (const ext of ['xls','xlsx'] as const) {
    const parsed = await readOrder(workbook(ext));
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[1]?.article).toBe('000123');
    expect(parsed.rows[1]?.quantity).toBe('1.5');
  }
  expect((await readOrder(workbook('xlsx',true))).errors).toHaveLength(1);
  expect((await readOrder(undefined)).errors).toHaveLength(1);
});

test('Один заказ, две отдельные строки M2, привязка с сохранением ФАКТ', async () => {
  await seedRefs();
  await seedExtra.clear();
  const customer = '66666666-6666-6666-6666-666666666602';
  const {rows:[selected]} = await pool.query(`insert into contract(name,counterparty_id,kind)
    values ('Договор для импорта',$1,'customer') returning id`,[customer]);
  const upload = (invalid: boolean, contract = selected.id, date = '2024-02-29') => {
    const body = new FormData();
    body.append('workbook', workbook('xlsx', invalid));
    body.append('customerId',customer);
    body.append('orderDate',date);
    if (contract) body.append('contractId',contract);
    return request('/ui/lines/paste',{method:'POST',body,headers:{'HX-Request':'true'}},'manager');
  };
  const lines = async () => (await pool.query(`select l.*, f.fact_name, f.fact_article, f.vehicle_plate from line l
    join line_fact f on f.id=l.id where f.client_order_number='XLS-TEST' order by f.fact_article desc`)).rows;
  expect((await upload(false,selected.id,'2025-02-29')).status).toBe(400);
  expect((await upload(false,selected.id,'')).status).toBe(400);
  expect((await upload(true)).status).toBe(400);

  expect((await upload(false,'ee000000-0000-0000-0000-000000000003')).status).toBe(400);
  await pool.query('update contract set inactive=true where id=$1',[selected.id]);
  expect((await upload(false)).status).toBe(400);
  await pool.query('update contract set inactive=false where id=$1',[selected.id]);
  expect(await lines()).toHaveLength(0);
  const started = (await pool.query('select clock_timestamp() as at')).rows[0].at;
  const response = await upload(false);
  expect(response.status).toBe(200);
  const url = response.headers.get('HX-Redirect')!;
  expect(url).toContain('/lines?');
  const rows = await lines();
  expect(rows).toHaveLength(2);
  const dates = await pool.query(`select o.date::date::text as day,l.order_date=o.date as matches,
    o.created_at >= $2 and l.created_at >= $2 as fresh from customer_order o
    join line l on l.customer_order_id=o.id where o.id=$1`,[rows[0].customer_order_id,started]);
  expect(dates.rows).toEqual(Array(2).fill({day:'2024-02-29',matches:true,fresh:true}));
  expect(rows[1].nomenclature_id).toBeNull();
  expect(rows[0].customer_order_id).toBe(rows[1].customer_order_id);
  for (const row of rows) expect(row).toMatchObject({customer_id:customer, contract_id:selected.id});
  const header = await pool.query('select counterparty_id,contract_id from customer_order where id=$1',[rows[0].customer_order_id]);
  expect(header.rows[0]).toEqual({counterparty_id:customer,contract_id:selected.id});
  expect(rows[0]).toMatchObject({process_id:'happy',process_step:3,nomenclature_id:expect.any(String),
    vehicle_plate:'А123ВС77',territory:'Москва',fact_article:'FLT-OIL-001'});
  const imported = await (await request(url,{headers:{accept:'text/html'}},'manager')).text();
  expect(imported).toContain('29.02.2024');
  // Подбор находится в колонке задач, а после импорта открывается общий список.
  const tasksUrl = url.replace('tasks=all','tasks=manager');
  for (const role of ['manager','admin','storekeeper','mechanic']) {
    const html = await (await request(tasksUrl,{headers:{accept:'text/html'}},role)).text();
    expect((html.match(/class="catalog-picker"/g) ?? []).length).toBe(['manager','admin'].includes(role) ? 1 : 0);
  }
  const card = async (role:string) => {
    const response=await request('/ui/lines/'+rows[0].id+'/card',{},role);
    expect(response.status).toBe(200);
    return await response.json() as {comparison:{client:string[],internal:(string|null)[]}};
  };
  expect((await card('admin')).comparison).toEqual({client:['FLT-OIL-001','Фильтр от клиента'],internal:['FLT-OIL-001','Фильтр масляный']});
  const lookup = (q:string) => request('/ui/unidentified/parts?q='+encodeURIComponent(q),{},'manager').then(r=>r.json()) as Promise<{id:string}[]>;
  expect(await lookup('FL')).toEqual([]);
  expect((await lookup('фил')).length).toBeGreaterThan(0);
  const part = (await lookup('FLT-OIL-001'))[0]!;
  const bind = (role:string) => request('/ui/lines/'+rows[1].id+'/catalog',{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify({version:rows[1].version,nomenclatureId:part.id,confirmed:true})},role);
  expect((await bind('storekeeper')).status).toBe(403);
  await pool.query('update nomenclature set stock_enabled=false where id=$1',[part.id]);
  try {
    expect((await lookup('FLT-OIL-001'))[0]).toMatchObject({stockEnabled:false});
    expect((await bind('admin')).status).toBe(409);
    const {matchImportedParts}=await import('../../src/import-matching');
    expect(await matchImportedParts(pool,[{article:'FLT-OIL-001',name:'Фильтр масляный'}])).toEqual([null]);
  } finally {
    await pool.query('update nomenclature set stock_enabled=true where id=$1',[part.id]);
  }
  expect((await bind('admin')).status).toBe(200);
  const after = await lines();
  expect(after[0]).toMatchObject({nomenclature_id:part.id,fact_name:'Фильтр от клиента',fact_article:'FLT-OIL-001'});
  expect(after[1].nomenclature_id).toBe(part.id);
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

test('CSV · точный артикул или название, конфликт, дубли и неполное совпадение',async()=>{
  await seedRefs();
  await seedExtra.clear();
  const text=[
    'Наименование;Артикул;Кол-во',
    'Название клиента;spk-ir-001;4',
    'ФИЛЬТР ВОЗДУШНЫЙ;;2',
    'Фильтр воздушный;SPK-IR-001;1',
    'Свеча;SPK-IR-01;1',
    'Неизвестная деталь;DUP-CSV;1',
    'Уникальная деталь CSV;DUP-CSV;1',
  ].join('\n');
  await pool.query(`insert into nomenclature(name,article,kind,unit_id)
    select v.name,'DUP-CSV','good',n.unit_id from nomenclature n
    cross join (values ('Уникальная деталь CSV'),('Вторая деталь CSV')) v(name)
    where n.article='SPK-IR-001'`);
  try {
    const form=new FormData();
    form.set('workbook',new File([text],'test.csv'));
    form.set('customerId','66666666-6666-6666-6666-666666666601');
    form.set('contractId','ee000000-0000-0000-0000-000000000003');
    const send=(suffix:string)=>request('/ui/lines/paste'+suffix,{method:'POST',body:form},'manager');
    expect((await send('-preview')).status).toBe(404);
    expect((await send('')).status).toBe(200);
    const {rows}=await pool.query(`select f.fact_name,n.name from line l join line_fact f on f.id=l.id
      left join nomenclature n on n.id=l.nomenclature_id`);
    expect(Object.fromEntries(rows.map(r=>[r.fact_name,r.name]))).toEqual({
      'Название клиента':'Свеча зажигания','ФИЛЬТР ВОЗДУШНЫЙ':'Фильтр воздушный',
      'Фильтр воздушный':null,'Свеча':null,'Неизвестная деталь':null,'Уникальная деталь CSV':'Уникальная деталь CSV',
    });
  } finally {
    await seedExtra.clear();
    await pool.query("delete from nomenclature where article='DUP-CSV'");
  }
});

test('Без договора — ручной список и Excel создают по одному заказу без подстановки договора',async()=>{
  await seedRefs();
  await seedExtra.clear();
  const customer='66666666-6666-6666-6666-666666666601';
  const send=(data:FormData)=>{
    data.set('customerId',customer);
    data.set('orderDate','2026-03-12');
    return request('/ui/lines/paste',{method:'POST',body:data},'manager');
  };
  const input=new FormData();
  const rows=[['','','','Фильтр','00012','1,5','шт'],['','','','Масло','123','2','л']];
  input.set('manualRows',JSON.stringify([...rows,['','','','Деталь','','0','шт']]));
  expect((await send(input)).status).toBe(400);
  expect((await pool.query('select id from customer_order')).rowCount).toBe(0);
  input.set('manualRows',JSON.stringify(rows));
  expect((await send(input)).status).toBe(200);
  const excel=new FormData();
  excel.set('contractId','');
  excel.set('workbook',workbook('xlsx'));
  expect((await send(excel)).status).toBe(200);
  const result=await pool.query(`select o.id from customer_order o join line l on l.customer_order_id=o.id
    where o.contract_id is null and l.contract_id is null and o.counterparty_id=$1 and l.customer_id=$1
      and o.date='2026-03-12' and l.order_date=o.date group by o.id having count(*)=2`,[customer]);
  expect(result.rowCount).toBe(2);
  expect((await pool.query("select quantity::float as qty from line join line_fact using(id) where fact_article='00012'")).rows).toEqual([{qty:1.5}]);
});

test('Три формы клиента распознаются по содержимому Excel',async()=>{
  async function parse(data:(string|number)[][]) {
    const book=utils.book_new();
    utils.book_append_sheet(book,utils.aoa_to_sheet(data),'Лист');
    return readOrder(new File([write(book,{type:'array',bookType:'xlsx'})],'заявка.xlsx'));
  }
  const header=['Дата заказа','Номер заказа','Артикул','Наименование','Кол-во','Закрепление','Гос.номер','Код AvtoALL'];
  const item=['24.12.2026','000000127','012','Бак',2,'База','А123','1234'];
  const first=await parse([header,item]);
  expect(first.errors).toEqual([]);
  expect(first.date).toBe('2026-12-24');
  expect(first.rows[0]).toMatchObject({article:'012',clientNumber:'000000127',base:'База',plate:'А123',comment:'Код AvtoALL 1234'});
  expect((await parse([header,item,['24.12.2026','128','13','Бак',1]])).errors).toHaveLength(1);
  const second=await parse([['№№','артикул ','Наименование','кол-во'],[28],[29,'','Масло','400 л','https://example.org']]);
  expect(second.errors).toEqual([]);
  expect(second.rows).toHaveLength(1);
  expect(second.rows[0]).toMatchObject({line:3,quantity:'400',unit:'л',article:null,comment:'https://example.org'});
  const third=await parse([['','Клиент № 7 от 17.12.2026'],['№ п/п','Наименование','Автомобиль','Кол-во','Артикул','Примечание','Ссылка на товар '],
    [1,'Насос','МТЗ',2,'К-15','Срочно','https://example.org']]);
  expect(third.errors).toEqual([]);
  expect(third.date).toBe('2026-12-17');
  expect(third.rows[0]).toMatchObject({clientNumber:'7',unit:'шт',plate:'МТЗ',comment:'Срочно\nhttps://example.org'});
});

test('Ручной номер приоритетнее файла для заказа и всех строк, пустое поле сохраняет номер файла',async()=>{
  await seedRefs();
  await seedExtra.clear();
  for (const [entered,expected] of [['  0007-А  ','0007-А'],['  ','XLS-TEST']] as const) {
    const body=new FormData();
    body.set('customerId','66666666-6666-6666-6666-666666666602');
    body.set('workbook',workbook('xlsx'));
    body.set('clientOrderNumber',entered);
    const response=await request('/ui/lines/paste',{method:'POST',body,headers:{'HX-Request':'true'}},'manager');
    expect(response.status).toBe(200);
    const number=new URL(response.headers.get('HX-Redirect')!,'http://localhost').searchParams.get('number');
    const {rows}=await pool.query(`select o.client_order_number as header,f.client_order_number as item
      from customer_order o join line l on l.customer_order_id=o.id join line_fact f on f.id=l.id
      where l.internal_order_number=$1`,[number]);
    expect(rows).toEqual(Array(2).fill({header:expected,item:expected}));
  }
});

test('Правки предпросмотра меняют строки файла, вид услуги проверяется по справочнику',async()=>{
  await seedRefs();
  await seedExtra.clear();
  const file=workbook('xlsx');
  const {rows}=await readOrder(file);
  const line=rows[0]!.line;
  const types=await pool.query("select id,code from service_kind where kind='line-type' and active");
  const type=(code:string)=>types.rows.find(row=>row.code===code).id;
  async function send(quantity:string,categoryId:string) {
    const body=new FormData();
    body.set('customerId','66666666-6666-6666-6666-666666666602');
    body.set('workbook',file);
    body.set('previewEdits',JSON.stringify({defaultId:type('2'),edits:[
      {line,categoryId,quantity,article:'001234',name:'Исправленная позиция',comment:'Проверено'}
    ]}));
    return request('/ui/lines/paste',{method:'POST',body,headers:{'HX-Request':'true'}},'manager');
  }
  expect((await send('0',type('3'))).status).toBe(400);
  expect((await send('1',crypto.randomUUID())).status).toBe(400);
  const response=await send('3,5',type('3'));
  expect(response.status).toBe(200);
  const number=new URL(response.headers.get('HX-Redirect')!,'http://localhost').searchParams.get('number');
  const saved=await pool.query(`select s.code,f.fact_name,f.fact_article,l.quantity::float qty,l.comment
    from line l join line_fact f on f.id=l.id join service_kind s on s.id=l.service_category_id
    where l.internal_order_number=$1 order by s.code`,[number]);
  expect(saved.rows).toMatchObject([{code:'2'},{code:'3',fact_name:'Исправленная позиция',
    fact_article:'001234',qty:3.5,comment:'Проверено'}]);
});
