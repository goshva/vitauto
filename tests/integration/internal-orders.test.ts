import { afterEach, beforeEach, expect, test } from 'bun:test';
import { seedExtra, seedRefs } from '../../db/seed.ts';
import { purchaseOrganizations } from '../../src/supplier-draft.ts';
import { pool } from '../../src/db.ts';
import { request } from '../helpers/request.ts';

const vit = '55555555-5555-5555-5555-555555555501';
const ip = crypto.randomUUID();
const directions = [[ip, vit], [vit, ip]] as const;
const buyers: string[] = [];

beforeEach(async () => {
  await seedRefs();
  await seedExtra.clear();
  await pool.query("insert into organization(id,name,inn) values ($1,'ИП НАШ','3245234')", [ip]);
});

afterEach(async () => {
  await seedExtra.clear();
  await pool.query('delete from contract where counterparty_id = any($1::uuid[])', [buyers]);
  await pool.query('delete from counterparty where id = any($1::uuid[])', [buyers]);
  buyers.length = 0;
  await pool.query('delete from organization where id=$1', [ip]);
});

async function agreement(buyer: string, seller: string) {
  const { rows: [customer] } = await pool.query(`insert into counterparty(name,inn,is_customer)
    select name,inn,true from organization where id=$1 returning id`, [buyer]);
  buyers.push(customer.id);
  const { rows: [contract] } = await pool.query(`insert into contract(name,counterparty_id,kind,organization_id)
    values ('Внутренний договор',$1,'customer',$2) returning id`, [customer.id, seller]);
  return { customerId: customer.id, contractId: contract.id };
}

function submit(customerId: string, contractId = '') {
  return request('/ui/lines/paste', {
    method: 'POST', headers: { 'HX-Request': 'true' },
    body: new URLSearchParams({
      customerId, contractId, orderDate: '2026-12-28', clientOrderNumber: 'INT-01',
      manualRows: JSON.stringify([
        ['', '', '', 'Фильтр масляный', 'FLT-OIL-001', '2', 'шт'],
        ['', '', '', 'Свеча зажигания', 'SPK-IR-001', '3', 'шт'],
      ]),
    }),
  }, 'manager');
}

async function expectEmpty() {
  const { rows } = await pool.query(`select (select count(*)::int from customer_order) orders,
    (select count(*)::int from line) lines`);
  expect(rows[0]).toEqual({ orders: 0, lines: 0 });
}

test('ИП НАШ и ВИТАВТО без карточек контрагентов нельзя подставить в поле заказчика', async () => {
  for (const [customerId, organizationId] of directions) {
    expect((await submit(customerId)).status).toBe(400);
    const response = await request('/imports', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ customerId, organizationId, rows: [{ name: 'Фильтр', article: 'FLT-OIL-001', qty: '2' }] }),
    }, 'manager');
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('customerId');
  }
  await expectEmpty();
});

test('чужой договор отклоняется до создания заказа и обеих строк', async () => {
  const a = await agreement(ip, vit);
  const b = await agreement(vit, ip);
  expect((await submit(a.customerId, b.contractId)).status).toBe(400);
  await expectEmpty();
});

test('встречные заказы через контрагентов с одним номером заявки сохраняют по две свои строки', async () => {
  const orders = new Set<string>();
  for (const [buyer, seller] of directions) {
    const { customerId, contractId } = await agreement(buyer, seller);
    const response = await submit(customerId, contractId);
    expect(response.status).toBe(200);
    expect(response.headers.get('HX-Redirect')).toBeTruthy();
    const { rows } = await pool.query(`select o.id, o.organization_id, o.counterparty_id, o.contract_id,
      l.customer_id, l.contract_id line_contract, l.operation, l.quantity::int qty, f.fact_article
      from customer_order o join line l on l.customer_order_id=o.id join line_fact f on f.id=l.id
      where o.counterparty_id=$1 order by f.fact_article`, [customerId]);
    expect(rows).toHaveLength(2);
    const id = rows[0].id;
    orders.add(id);
    const common = { id, organization_id: seller, counterparty_id: customerId, contract_id: contractId,
      customer_id: customerId, line_contract: contractId, operation: 'sale' };
    expect(rows).toEqual([
      { ...common, qty: 2, fact_article: 'FLT-OIL-001' },
      { ...common, qty: 3, fact_article: 'SPK-IR-001' },
    ]);
  }
  expect(orders.size).toBe(2);
});

test('новая организация получает связанную карточку заказчика и поставщика', async () => {
  const values = { name:'Тест Авто', inn:'7700123456', kpp:'770101001', ogrn:'1027700123456', code:'ТА', full_name:'ООО Тест Авто' };
  const result = await request('/directories?kind=organizations', {
    method:'POST', body:new URLSearchParams(values),
  }, 'admin');
  expect(result.status).toBe(303);
  const id = new URL(result.headers.get('location')!, 'http://localhost').searchParams.get('added');
  try {
    const {rows} = await pool.query(`select cp.* from organization o join counterparty cp on cp.id=o.counterparty_id where o.id=$1`, [id]);
    expect(rows).toHaveLength(1);
    buyers.push(rows[0].id);
    expect(rows[0]).toMatchObject({...values, is_customer:true, is_supplier:true, inactive:false});
  } finally {
    await pool.query('delete from organization where id=$1',[id]);
  }
});

test('закупка наследует организацию заказа или сохраняет выбранную без изменения продажи', async () => {
  const a = await agreement(vit,ip);
  expect((await submit(a.customerId,a.contractId)).status).toBe(200);
  const {rows} = await pool.query('select id from line order by id');
  const choices = await purchaseOrganizations(rows[0].id);
  expect(choices[0]).toMatchObject({id:ip,preferred:true});
  expect(choices.some(o=>o.id===vit)).toBe(true);
  const buy = (lineId:string, organizationId?:string) => request('/supplier-orders', {
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({lineId,organizationId,supplierId:'66666666-6666-6666-6666-666666666604'}),
  }, 'manager');
  await pool.query('update organization set inactive=true where id=$1',[ip]);
  expect((await buy(rows[0].id,ip)).status).toBe(400);
  expect((await purchaseOrganizations(rows[0].id)).some(o=>o.id===ip)).toBe(false);
  await pool.query('update organization set inactive=false where id=$1',[ip]);
  expect((await buy(rows[0].id)).status).toBe(201);
  const selected = await buy(rows[1].id,vit);
  expect(selected.status).toBe(201);
  const {id} = await selected.json() as {id:string};
  const detail = await request('/supplier-orders/'+id, {}, 'manager');
  expect(await detail.json()).toMatchObject({header:{organization_id:vit}});
  expect((await pool.query(`select c.organization_id sale,s.organization_id purchase from line l
    join supplier_order s on s.id=l.supplier_order_id join customer_order c on c.id=l.customer_order_id order by l.id`)).rows)
    .toEqual([{sale:ip,purchase:ip},{sale:ip,purchase:vit}]);
});
