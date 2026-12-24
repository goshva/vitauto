import { seedOrderMix } from './seed-order-mix.ts';
import { seedParts } from './seed-parts.ts';
import type { PoolClient } from 'pg';
import { pool } from '../src/db.ts';

// Два открытых заказа для проверки ручной работы после подбора номенклатуры (M2).
type MultiOrder = { number: string; items: [string,number,string][] };
const orders: MultiOrder[] = [
  { number:'DEMO-MULTI-01', items:[
    ['77777777-7777-7777-7777-777777777701',1,'Канистра масла 5W30 на ТО'],
    ['77777777-7777-7777-7777-777777777702',2,'Масляный фильтр на ТО'],
    ['77777777-7777-7777-7777-777777777706',1,'Воздушный фильтр двигателя'],
    ['77777777-7777-7777-7777-777777777707',1,'Салонный фильтр на ТО'],
    ['77777777-7777-7777-7777-777777777705',4,'Комплект свечей зажигания'],
  ] },
  { number:'DEMO-MULTI-02', items:[
    ['77777777-7777-7777-7777-777777777706',2,'Два воздушных фильтра'],
    ['77777777-7777-7777-7777-777777777707',3,'Фильтры салона на три машины'],
    ['77777777-7777-7777-7777-777777777701',3,'Моторное масло 5W-30'],
    ['77777777-7777-7777-7777-777777777702',3,'Масляные фильтры'],
    ['77777777-7777-7777-7777-777777777703',2,'Передние тормозные колодки'],
    ['77777777-7777-7777-7777-777777777704',1,'Антифриз G12+'],
  ] },
];

// Дополнительные заказы из загруженного каталога. Один заказ — одна модель.
async function catalogOrders(db: PoolClient): Promise<MultiOrder[]> {
  const models = ['ГАЗ-3302','ВАЗ-2110','КАМАЗ','МТЗ','FORD Transit','RENAULT Logan',
    'ВАЗ-2108','УАЗ-3163','HYUNDAI Solaris','KIA Rio','FORD Focus','ГАЗель Next',
    'ВАЗ-2121','ГАЗ-3110','УАЗ-452','ВАЗ-2101','ГАЗ-53','ВАЗ-2107'];
  const result: MultiOrder[] = [];
  for (const [i,model] of models.entries()) {
    const size = 5 + i % 2;
    const number = 'DEMO-MULTI-' + String(i+3).padStart(2,'0');
    const parts = await db.query<{id:string; name:string}>(`
      select id,name from nomenclature
      where kind='good' and deleted_at is null and article is not null
        and name like $1 and id=md5('vitauto-stock-parts-v1/' || code)::uuid
      order by id limit $2`, ['%'+model+'%',size]);
    if (parts.rows.length === size) {
      result.push({number,items:parts.rows.map((p,j) => [p.id,j === 1 ? 2 : 1,p.name])});
    }
  }
  return result;
}

export async function seedMultiOrders(db: PoolClient) {
  const added = await seedN1Orders(db);
  return added + await insertOrders(db, [...orders,...await catalogOrders(db)], 3);
}

// Два независимых заказа по четыре строки на N1.
export async function seedN1Orders(db: PoolClient) {
  return insertOrders(db, orders.map(({items},i) => ({
    number: 'DEMO-N1-0' + (i+1), items: items.slice(0,4),
  })), 1);
}

async function seedLargeOrders(db: PoolClient) {
  const sizes = [25, 30, 40, 50, 60, 75, 80, 90, 95, 100];
  await seedParts(db, Array.from({length: 150}, (_,i) => 'large-order-'+i));
  const parts = await db.query<{id:string; name:string}>(`
    select id,name from nomenclature
    where kind='good' and deleted_at is null and article is not null
    order by id limit $1`, [Math.max(...sizes)]);
  let offset = 0;
  const orders = sizes.map((size,i): MultiOrder => {
    if (parts.rows.length < size) throw Error('Недостаточно позиций каталога');
    const items = Array.from({length:size}, (_,j) => parts.rows[(offset+j)%parts.rows.length]!);
    offset += size;
    return {number:'DEMO-LARGE-'+(11+i), items:items.map((p,j)=>[p.id,1+j%4,p.name])};
  });
  return await insertOrders(db,orders.slice(0,5),1) + await insertOrders(db,orders.slice(5),3);
}

async function insertOrders(db: PoolClient, fixtures: MultiOrder[], step: 1 | 3) {
  await db.query("select pg_advisory_xact_lock(hashtext('demo-multi-orders'))");
  let created = 0;
  for (const {number,items} of fixtures) {
    const customer = Number(number.slice(-2)) <= 2 ? 1 : 2 + Number(number.slice(-2)) % 2;
    const head = await db.query(`insert into customer_order
      (id,number,client_order_number,date,operation,status,counterparty_id,author_id)
      values(md5($1)::uuid,$1,$1,'2026-12-12','sale','in_work',
             $2,'11111111-aaaa-1111-1111-111111111102')
      on conflict (id) do nothing returning id,counterparty_id,author_id`,[number,'66666666-6666-6666-6666-66666666660'+customer]);
    created += head.rowCount ?? 0;
    // У старых двух заказов дополняем только новые позиции. Состав остальных фиксируем при создании.
    if (!head.rowCount && (step === 1 || customer !== 1)) continue;
    const order = head.rows[0] ?? (await db.query(`select id,counterparty_id,author_id from customer_order
      where id=md5($1)::uuid and number=$1 and operation='sale' and status='in_work' for update`,[number])).rows[0];
    if (!order) continue;
    const available = await db.query(`select id from nomenclature where id=any($1::uuid[]) and kind='good' and deleted_at is null`,
      [items.map(([id]) => id)]);
    if (available.rowCount !== items.length) throw Error('Неполный набор деталей для '+number);
    const additions = head.rowCount ? items : items.slice(number === 'DEMO-MULTI-01' ? 3 : 2);
    for (const [part,quantity,description] of additions) {
      const line = await db.query(`insert into line
        (id,customer_order_id,customer_id,internal_order_number,author_id,order_date,operation,status,
         process_id,process_step,nomenclature_id,quantity)
        select md5($1 || '/' || n.id::text)::uuid,$2,$3,$1,$4,'2026-12-12','sale','new','happy',$7,n.id,$5
          from nomenclature n where n.id=$6 and n.kind='good' and n.deleted_at is null
          and not exists (select 1 from line l where l.customer_order_id=$2 and l.nomenclature_id=n.id and l.operation='sale')
        on conflict (id) do nothing returning id`,[number,order.id,order.counterparty_id,order.author_id,quantity,part,step]);
      if (!line.rowCount) continue;
      const id = line.rows[0].id;
      await db.query(`insert into line_fact(id,client_order_number,fact_name,fact_qty,fact_unit,fact_article)
        select $1,$2,$3,$4,u.name,n.article from nomenclature n left join unit u on u.id=n.unit_id where n.id=$5`,
        [id,number,description,String(quantity),part]);
      await db.query('insert into line_mark(id,marked) values ($1,false)',[id]);
    }

  }
  return created;
}

export async function applyMultiOrders(n1Only = false, largeOnly = false) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    const count = largeOnly ? await seedLargeOrders(db) : n1Only ? await seedN1Orders(db)
      : await seedMultiOrders(db) + await seedOrderMix(db);
    await db.query('commit');
    console.log(`Добавлено многопозиционных заказов: ${count}`);
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally { db.release(); }
}

if (import.meta.main) {
  try { await applyMultiOrders(process.argv[2] === '--n1', process.argv[2] === '--large'); }
  finally { await pool.end(); }
}
