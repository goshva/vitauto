import { demoCells, demoZone } from './seed-zones.ts';
import { seedTransfers } from './seed-transfers.ts';
import type { PoolClient } from 'pg';
import { readFileSync } from 'node:fs';
import { pool } from '../src/db.ts';
import { PROCESSES } from '../src/domain/process-map.ts';
import { savePicking } from '../src/picking.ts';

const manager = '11111111-aaaa-1111-1111-111111111102';
const keeper = '11111111-aaaa-1111-1111-111111111103';
const customer = '66666666-6666-6666-6666-666666666601';
const contract = 'ee000000-0000-0000-0000-000000000003';
const warehouse = '44444444-4444-4444-4444-444444444401';

// Два заказа со своим приходом и резервом. Повторный запуск не возвращает строки на K3.
async function createOrders(db:PoolClient, step:number) {
  const {cell_id:cell,zone_id:zone} = (await demoCells(db))(demoZone('stock',step,''));
  for (const suffix of ['01','02']) {
    const number = 'ДЕМО-КОМПЛ-'+suffix;
    const order = await db.query(`insert into customer_order
      (id,number,date,operation,client_order_number,counterparty_id,contract_id,organization_id,ship_date,total,author_id)
      values(md5($1)::uuid,$1,current_date,'sale',$1,$2,$3,'55555555-5555-5555-5555-555555555501',current_date+1,0,$4)
      on conflict (id) do nothing returning id`,[number,customer,contract,manager]);
    if (!order.rowCount) continue;
    const orderId = order.rows[0].id;
    for (const n of [1,3,4,5,6]) {
      const item = '77777777-7777-7777-7777-77777777770'+n;
      const qty = n===5 ? 4 : Number(suffix);
      const {rows:[line]} = await db.query(`insert into line
        (id,customer_order_id,operation,status,quantity,nomenclature_id,customer_id,contract_id,
         order_date,internal_order_number,process_id,process_step,warehouse_id,cell_id,sale_price,author_id,zone_id)
        values(md5($1::text||$2::text)::uuid,$1::uuid,'sale','assembly',$3,$2::uuid,$4,$5,
         current_date,$6,'stock',$7,$8,$9,$10,$11,$12) returning id`,
        [orderId,item,qty,customer,contract,number,step,warehouse,cell,500+n*100,manager,zone]);
      await db.query(`insert into line_fact(id,client_order_number,fact_name,fact_qty,fact_article,fact_unit)
        select $1,$2,n.name,$3,n.article,u.name from nomenclature n join unit u on u.id=n.unit_id where n.id=$4`,
        [line.id,number,String(qty),item]);
      await db.query('insert into line_mark(id,marked) values ($1,false)',[line.id]);
      for (const kind of ['receipt','reserve'])
        await db.query(`insert into stock_move(line_id,nomenclature_id,warehouse_id,cell_id,kind,quantity,comment,author_id)
          values($1,$2,$3,$4,$5,$6,$7,$8)`,[line.id,item,warehouse,cell,kind,qty,number,kind==='reserve'?manager:keeper]);
      await savePicking(db,line.id,'stock',step-1,manager,false);
    }
    await db.query(`update customer_order set total=(select sum(quantity*sale_price) from line
      where customer_order_id=$1) where id=$1`,[orderId]);
  }
}

export async function seedPicking(db:PoolClient) {
  await seedTransfers(db);
  await db.query("select pg_advisory_xact_lock(hashtext('demo-picking-v1'))");
  for (const process of PROCESSES) for (const step of process.steps) {
    if (!step.nodes.includes('K3') || !process.steps[step.n-2]?.nodes.includes('M9')) continue;
    if (process.id==='stock') await createOrders(db,step.n);
    const key = 'vitauto-full-grid-v1/'+process.id+'/'+step.n+'/line';
    const {rows} = await db.query(`select id from line l where id=md5($1)::uuid and not deleted
      and process_id=$2 and process_step=$3 and status='assembly' and operation='sale'
      and not exists(select 1 from step_evidence where line_id=l.id and process_id=$2
        and process_step in ($3-1,$3)) for update`,[key,process.id,step.n]);
    if (rows.length) await savePicking(db,rows[0].id,process.id,step.n-1,manager,false);
  }
}

// Обновление ранее развёрнутой демобазы без очистки пользовательских данных.
export async function updateDemoDocuments() {
  const db = await pool.connect();
  try {
    await db.query('begin');
    await db.query(readFileSync(new URL('./seed/showcase-links.sql',import.meta.url),'utf8'));
    await db.query(`update line l set work_order_id=w.id,version=l.version+1,updated_at=now()
      from work_order w where l.work_order_id is null and not l.deleted and w.deleted_at is null
      and (l.id,w.number) in (('b0000000-0000-0000-0000-00000000000b'::uuid,'ЗН-CAR_REPAIR_IN'),
                             ('b0000000-0000-0000-0000-00000000000c'::uuid,'ЗН-REPAIR_STOCK'))`);
    await seedPicking(db);
    await db.query('commit');
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally { db.release(); }
}

if (import.meta.main) {
  try { await updateDemoDocuments(); } finally { await pool.end(); }
}
