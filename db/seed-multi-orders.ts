import type { PoolClient } from 'pg';
import { pool } from '../src/db.ts';

// Два открытых заказа для проверки ручной работы после подбора номенклатуры (M2).
const orders = [
  { number:'DEMO-MULTI-01', items:[
    ['77777777-7777-7777-7777-777777777701',1,'Канистра масла 5W30 на ТО'],
    ['77777777-7777-7777-7777-777777777702',2,'Масляный фильтр на ТО'],
    ['77777777-7777-7777-7777-777777777706',1,'Воздушный фильтр двигателя'],
  ] },
  { number:'DEMO-MULTI-02', items:[
    ['77777777-7777-7777-7777-777777777706',2,'Два воздушных фильтра'],
    ['77777777-7777-7777-7777-777777777707',3,'Фильтры салона на три машины'],
  ] },
] as const;

export async function seedMultiOrders(db: PoolClient) {
  let created = 0;
  for (const {number,items} of orders) {
    const head = await db.query(`insert into customer_order
      (id,number,client_order_number,date,operation,status,counterparty_id,author_id)
      values(md5($1)::uuid,$1,$1,'2026-12-12','sale','in_work',
             '66666666-6666-6666-6666-666666666601','11111111-aaaa-1111-1111-111111111102')
      on conflict (id) do nothing returning id,counterparty_id,author_id`,[number]);
    if (!head.rowCount) continue;
    const order = head.rows[0];
    for (const [part,quantity,description] of items) {
      const line = await db.query(`insert into line
        (id,customer_order_id,customer_id,internal_order_number,author_id,order_date,operation,status,
         process_id,process_step,nomenclature_id,quantity)
        select md5($1 || '/' || n.id::text)::uuid,$2,$3,$1,$4,'2026-12-12','sale','new','happy',3,n.id,$5
          from nomenclature n where n.id=$6 and n.kind='good' and n.deleted_at is null
        returning id`,[number,order.id,order.counterparty_id,order.author_id,quantity,part]);
      if (!line.rowCount) throw Error('Для заказа '+number+' требуется товар '+part+' из базового справочника.');
      const id = line.rows[0].id;
      await db.query(`insert into line_fact(id,client_order_number,fact_name,fact_qty,fact_unit)
        select $1,$2,$3,$4,u.name from nomenclature n left join unit u on u.id=n.unit_id where n.id=$5`,
        [id,number,description,String(quantity),part]);
      await db.query('insert into line_mark(id,marked) values ($1,false)',[id]);
    }
    created++;
  }
  return created;
}

if (import.meta.main) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    const count = await seedMultiOrders(db);
    await db.query('commit');
    console.log(`Добавлено многопозиционных заказов: ${count}`);
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally { db.release(); await pool.end(); }
}
