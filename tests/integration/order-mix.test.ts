import {test,expect} from 'bun:test';
import {pool} from '../../src/db.ts';
import {seedRefs,resetTo} from '../../db/seed.ts';
import {seedOrderMix,orderStats} from '../../db/seed-order-mix.ts';
import {stepAt} from '../../src/domain/step-move.ts';
import {pickingDocs} from '../../src/picking.ts';
import {supplierDetail} from '../../src/supplier-order-detail.ts';

test('Демозаказы · состав, движения, частичные операции и повторное развёртывание',async()=>{
  await seedRefs();
  await resetTo('happy');
  const db=await pool.connect();
  try {
    await db.query('begin');
    expect(await seedOrderMix(db)).toBeGreaterThan(0);
    await db.query('commit');
    for (const supplier of [false,true]) {
      const stats=await orderStats(db,supplier);
      expect(stats.multi/stats.total).toBeGreaterThanOrEqual(0.8);
      expect(stats.multi/stats.total).toBeLessThanOrEqual(0.9);
      expect(Number(stats.mean)).toBeGreaterThanOrEqual(5);
      expect(Number(stats.mean)).toBeLessThanOrEqual(6);
    }
    const sizes=await db.query(`select count(distinct lower(trim(n.name)))::int as size
      from line l join nomenclature n on n.id=l.nomenclature_id where l.operation='sale'
      group by l.customer_order_id`);
    expect([...new Set(sizes.rows.map(r=>r.size))].sort((a,b)=>a-b)).toEqual(Array.from({length:15},(_,i)=>i+1));
    for (const [table,link,operation,price] of [
      ['customer_order','customer_order_id','sale','sale_price'],
      ['supplier_order','supplier_order_id','purchase','cost_price'],
      ['receipt','receipt_id','purchase','cost_price'],
      ['shipment','shipment_doc_id','sale','sale_price'],
    ]) {
      const bad=await db.query(`select d.number from ${table} d
        left join line l on l.${link}=d.id and l.operation=$1 and not l.deleted
        where d.number like '%ДЕМО-СБ-%' group by d.id
        having d.total is distinct from sum(l.quantity*l.${price})`,[operation]);
      expect(bad.rows).toEqual([]);
    }
    const bills=await db.query(`select s.number from supplier_order s left join invoice i on i.supplier_order_id=s.id
      where s.number like 'ЗП-ДЕМО-СБ-%' group by s.id having s.total is distinct from sum(i.amount)`);
    expect(bills.rows).toEqual([]);
    const bad=await db.query(`select b.batch_no from stock_balance sb join batch b on b.id=sb.batch_id
      where b.batch_no like 'ДЕМО-СБ-%' and (sb.on_hand<sb.reserved or sb.reserved<0)`);
    expect(bad.rows).toEqual([]);
    const placement=await db.query(`select l.process_id,l.process_step,l.status,z.code,n.name
      from line l join storage_cell c on c.id=l.cell_id join warehouse_zone z on z.id=c.zone_id
      join nomenclature n on n.id=l.nomenclature_id
      where l.operation='sale' and l.internal_order_number like 'ДЕМО-СБ-%'`);
    const locations=new Set(placement.rows.map(r=>r.status+'/'+r.code));
    expect([...locations].sort()).toEqual(['acceptance/REC','assembly/ASM','closed/SHP',
      'ready_to_ship/PACK','reserve/ASM','shipped/SHP']);
    const dispatched=await db.query(`select l.id from line l join stock_balance b on b.batch_id=l.batch_id
      and b.nomenclature_id=l.nomenclature_id where l.internal_order_number like 'ДЕМО-СБ-%'
      and l.operation='sale' and l.status in ('shipped','closed') and (b.on_hand<>0 or b.reserved<>0)`);
    expect(dispatched.rows).toEqual([]);
    const misplaced=await db.query(`select l.id from line l join stock_move m on m.line_id=l.id
      join storage_cell c on c.id=m.cell_id where l.internal_order_number like 'ДЕМО-СБ-%'
      and (l.cell_id is distinct from c.id or l.zone_id is distinct from c.zone_id)`);
    expect(misplaced.rows).toEqual([]);
    const example=async (i:number)=>(await db.query(`select * from line where internal_order_number=$1 and operation='sale'`,
      ['ДЕМО-СБ-00000'+i])).rows;
    const pay=await example(1);
    const order=await supplierDetail(pay.find(l=>l.supplier_order_id).supplier_order_id);
    expect(order?.bills.map(b=>b.status).sort()).toEqual(['paid','sent']);
    expect(Number(order!.bills.find(b=>b.status==='paid')!.amount)).toBeCloseTo(Number(order!.head.total)*0.4,2);
    const delivery=await example(2);
    expect(delivery.filter(l=>l.status==='acceptance')).toHaveLength(3);
    expect(delivery.filter(l=>l.status==='in_transit')).toHaveLength(4);
    const picking=await example(3);
    for(const l of picking) {
      const [task]=await pickingDocs(undefined,l.id);
      expect(!!task.completed).toBe(l.status==='ready_to_ship');
    }
    const shipped=await example(4);
    expect(shipped.filter(l=>l.shipment_doc_id)).toHaveLength(4);
    for(const group of [pay,delivery,picking,shipped]) {
      expect(new Set(group.map(l=>l.status)).size).toBeGreaterThan(1);
      for(const row of group) expect(stepAt(row.process_id,row.process_step)).not.toBeNull();
    }
    await db.query("update line set comment='Ручная правка' where id=$1",[pay[0].id]);
    await db.query('begin');
    expect(await seedOrderMix(db)).toBe(0);
    await db.query('commit');
    expect((await db.query('select comment from line where id=$1',[pay[0].id])).rows[0].comment).toBe('Ручная правка');
  } finally { await db.query('rollback'); db.release(); }
});
