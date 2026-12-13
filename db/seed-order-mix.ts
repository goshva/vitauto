import { demoCells, demoZone } from './seed-zones.ts';
import type { PoolClient } from 'pg';
import { readFileSync } from 'node:fs';
import { pool } from '../src/db.ts';
import { PROCESSES } from '../src/domain/process-map.ts';
import { stepAt } from '../src/domain/step-move.ts';

// Считаем разные названия, а не количество штук. Дочерняя закупка и продажа
// одного артикула не должны превращать его в две позиции поставщика.
export async function orderStats(db: PoolClient, supplier=false) {
  const {rows:[stats]} = await db.query<{total:number;multi:number;mean:string}>(`
    with sizes as (
      select d.id,count(distinct lower(trim(coalesce(nullif(trim(n.name),''),nullif(trim(f.fact_name),'')))))
        filter(where n.kind='good' or (n.kind is distinct from 'service' and l.norm_hours is null and l.service_type_id is null)) as size
      from ${supplier?'supplier_order':'customer_order'} d
      left join line l on ${supplier?'l.supplier_order_id=d.id':"l.customer_order_id=d.id and l.operation='sale'"} and not l.deleted
      left join nomenclature n on n.id=l.nomenclature_id left join line_fact f on f.id=l.id
      where d.deleted_at is null group by d.id)
    select count(*)::int total,count(*) filter(where size>1)::int multi,coalesce(round(avg(size),2),0) mean from sizes`);
  return stats!;
}

// m+x = 0.82*(n+x). На небольшой базе предусматриваем также одиночные заказы.
function plan(stats:{total:number;multi:number},minimum:number) {
  const count = Math.max(minimum,Math.ceil((82*stats.total-100*stats.multi)/18));
  return {count,multi:Math.min(count,Math.round((stats.total+count)*0.82)-stats.multi)};
}

const sizes = [6,7,5,8,2,3,4,9,10,11,12,13,14,15,5];
function sizeAt(i:number) {
  return sizes[i%60] ?? [5,6,6,7,5,6][i%6]!;
}

export async function seedOrderMix(db: PoolClient) {
  await db.query("select pg_advisory_xact_lock(hashtext('vitauto-order-mix-v1'))");
  const {rows:[{last}]} = await db.query(`select coalesce(max(right(number,6)::int),0) as last
    from customer_order where number ~ '^ДЕМО-СБ-[0-9]{6}$' and id=md5('mix/'||number)::uuid`);
  const clients = await orderStats(db), suppliers = await orderStats(db,true);
  // Повторный запуск и ручные изменения внутри рабочего диапазона не создают новую серию.
  const need = (n:typeof clients) => !last || n.multi < 0.8*n.total;
  const purchases = need(suppliers) ? plan(suppliers,last?0:40) : {count:0,multi:0};
  const sales = need(clients) || purchases.count ? plan(clients,Math.max(last?0:60,purchases.count)) : {count:0,multi:0};
  if (!sales.count) return 0;
  const orders = Array.from({length:sales.count},(_,i)=>{
    const number = 'ДЕМО-СБ-'+String(last+i+1).padStart(6,'0');
    const size = i<sales.multi ? sizeAt(i) : 1;
    const buy = i>=purchases.count ? 0 : i>=purchases.multi ? 1 : size;
    // В первом примере одна деталь уже есть на складе, остальные ожидают оплаты.
    const scenario = size===1 ? 'history' : i%60===0 && buy>=3 ? 'payment'
      : i%60===1 && buy>=2 ? 'delivery' : i%60===2 ? 'picking' : i%60===3 ? 'shipment'
      : i%5===0 ? 'shipment' : i%5===1 ? 'assembly' : i%5===2 && buy>=2 ? 'delivery' : 'history';
    return {number,idx:last+i+1,size,buy:scenario==='payment'?buy-1:buy,scenario};
  });
  const cellFor = await demoCells(db);
  const steps = PROCESSES.filter(p=>['happy','stock'].includes(p.id)).flatMap(p=>p.steps.map(s=>({
    route:p.id,node:s.nodes[0],step:s.n,
    step_cell:['M3','M9','K2','K3','M11','K5','M15'].includes(s.nodes[0]!)
      ? cellFor(demoZone(p.id,s.n,'')).cell_id : null,
    state:stepAt(p.id,s.n)!.status,
  })));
  await db.query(`create temp table mix_plan on commit drop as
    select * from jsonb_to_recordset($1) as p(number text,idx int,size int,buy int,scenario text)`,[JSON.stringify(orders)]);
  await db.query(`create temp table mix_steps on commit drop as
    select * from jsonb_to_recordset($1) as p(route text,node text,step int,state text,step_cell uuid)`,[JSON.stringify(steps)]);
  await db.query(readFileSync(new URL('./seed/order-mix.sql',import.meta.url),'utf8'));
  const check = await db.query(`select p.number from mix_plan p left join line l on l.customer_order_id=md5('mix/'||p.number)::uuid
    left join nomenclature n on n.id=l.nomenclature_id group by p.number,p.size,p.buy
    having count(distinct lower(trim(n.name))) filter(where l.operation='sale')<>p.size
      or count(distinct lower(trim(n.name))) filter(where l.operation='purchase')<>p.buy limit 1`);
  if (check.rowCount) throw Error('Неверный состав заказа '+check.rows[0].number);
  console.log('Состав заказов после наполнения',await orderStats(db),await orderStats(db,true));
  return orders.length;
}

export async function applyOrderMix() {
  const db = await pool.connect();
  try {
    await db.query('begin');
    const count = await seedOrderMix(db);
    await db.query('commit');
    console.log('Добавлено заказов клиентов',count);
  } catch (e) {
    await db.query('rollback');
    throw e;
  } finally { db.release(); }
}

if (import.meta.main) {
  try { await applyOrderMix(); } finally { await pool.end(); }
}
