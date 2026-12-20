import type { PoolClient } from 'pg';
import { pool } from '../src/db.ts';
import { processById } from '../src/domain/process-map.ts';
import { stepAt } from '../src/domain/step-move.ts';
import { createTransfer } from '../src/zone-tasks.ts';
import { savePicking } from '../src/picking.ts';
import { addMove } from '../src/stock-moves.ts';
import { demoCells, demoWarehouse } from './seed-zones.ts';

const manager='11111111-aaaa-1111-1111-111111111102';
const keeper='11111111-aaaa-1111-1111-111111111103';
const customer='66666666-6666-6666-6666-666666666601';
const examples=[
  {node:'M3',from:'SM',item:2,qty:2},
  {node:'K3',from:'BG',item:4,qty:1},
  {node:'M11',from:'ASM',item:5,qty:4},
  {node:'M12',from:'PACK',item:7,qty:3},
];

export async function seedTransfers(db:PoolClient) {
  await db.query("select pg_advisory_xact_lock(hashtext('demo-transfers-v1'))");
  const place=await demoCells(db);
  const step=(node:string)=>processById('stock')!.steps.find(s=>s.nodes.includes(node))!.n;
  let added=0;
  for (const seen of [false,true]) {
    const number=seen?'ДЕМО-ПЕР-02':'ДЕМО-ПЕР-01';
    const order=await db.query(`insert into customer_order(id,number,date,operation,client_order_number,
        counterparty_id,contract_id,organization_id,total,author_id)
      values(md5($1)::uuid,$1,current_date,'sale',$1,$2,'ee000000-0000-0000-0000-000000000003',
        '55555555-5555-5555-5555-555555555501',$3,$4) on conflict(id) do nothing returning id`,
      [number,customer,examples.reduce((sum,e)=>sum+e.qty*500,0),manager]);
    if (!order.rowCount) continue;
    await db.query(`insert into batch(id,code,name,batch_no)
      values(md5('batch/'||$1)::uuid,'П-'||$1,'Партия '||$1,$1)
      on conflict(id) do nothing`,[number]);
    const {rows:[lot]}=await db.query('select id from batch where id=md5(\'batch/\'||$1)::uuid',[number]);
    for (const {node,from,item,qty} of examples) {
      const n=step(node);
      const product='77777777-7777-7777-7777-77777777770'+item;
      const source=place(from);
      const {rows:[line]}=await db.query(`insert into line(id,operation,customer_order_id,internal_order_number,
          customer_id,contract_id,order_date,author_id,process_id,process_step,status,nomenclature_id,
          warehouse_id,cell_id,zone_id,batch_id,quantity,sale_price,comment)
        values(md5($1||'/'||$2)::uuid,'sale',$3,$1,$4,'ee000000-0000-0000-0000-000000000003',
          current_date,$5,'stock',$6,$7,$8,$9,$10,$11,$12,$13,500,'Демо · перемещение · '||$2) returning id`,
        [number,node,order.rows[0].id,customer,manager,n,stepAt('stock',n)!.status,product,
          demoWarehouse,source.cell_id,source.zone_id,lot.id,qty]);
      await db.query(`insert into line_fact(id,client_order_number,fact_name,fact_article,fact_qty,fact_unit)
        select $1,$2,n.name,n.article,$3,u.name from nomenclature n join unit u on u.id=n.unit_id where n.id=$4`,
        [line.id,number,String(qty),product]);
      await db.query('insert into line_mark(id,marked) values ($1,false)',[line.id]);
      for (const kind of ['receipt','reserve'] as const) {
        await addMove(db,{kind,lineId:line.id,nomenclatureId:product,warehouseId:demoWarehouse,
          cellId:source.cell_id,batchId:lot.id,quantity:qty,authorId:kind==='receipt'?keeper:manager,comment:number});
      }
      if (n>=step('K3')) await savePicking(db,line.id,'stock',step('M9'),manager,false);
      if (n>step('K3')) await savePicking(db,line.id,'stock',step('K3'),keeper,true);
      const created=await createTransfer(db,line.id,'stock',n);
      if (!created) throw Error('Нет перемещения для '+number+' · '+node);
      if (seen) await db.query('update zone_task set seen_by=$2,seen_at=now() where id=$1',[created.task.id,keeper]);
      added++;
    }
  }
  return added;
}

if (import.meta.main) {
  const db=await pool.connect();
  try {
    await db.query('begin');
    const count=await seedTransfers(db);
    await db.query('commit');
    console.log('Добавлено заданий на перемещение',count);
  } catch(e) { await db.query('rollback'); throw e; }
  finally { db.release(); await pool.end(); }
}
