import type { PoolClient } from 'pg';
import { pool } from '../src/db.ts';
import { processById } from '../src/domain/process-map.ts';
import type { ReturnStatus } from '../src/domain/return-state.ts';

const kinds = { return: 'client', return_mgr: 'supplier', return_internal: 'internal', cancel_supplier: 'supplier' } as const;
type Scenario = keyof typeof kinds;

function documentState(process: Scenario, step: number): ReturnStatus | null {
  const steps = processById(process)!.steps.filter(s => s.n <= step);
  const passed = (node: string) => steps.some(s => s.nodes.includes(node));
  if (!passed('N3') && !passed('M16')) return null;
  if (passed('P3') || (process === 'return_internal' && passed('M15'))) return 'closed';
  if (process === 'cancel_supplier' || (process === 'return' && passed('M16'))) return 'to_supplier';
  return passed('K6') ? 'accepted' : 'new';
}

export async function seedReturns(db: PoolClient,check=false) {
  await db.query("select pg_advisory_xact_lock(hashtext('full-grid-returns-v1'))");
  const { rows } = await db.query(`
    select l.*, co.number, co.organization_id, sh.id as source_shipment,
           so.contract_id as supplier_contract, so.counterparty_id as supplier
      from line l join customer_order co on co.id=l.customer_order_id and co.deleted_at is null
      left join shipment sh on sh.id=l.shipment_doc_id and sh.deleted_at is null
      left join supplier_order so on so.id=l.supplier_order_id and so.deleted_at is null
     where l.process_id=any($1::text[]) and not l.deleted and l.return_id is null
       and co.number like ('ПОЛН-' || l.process_id || '-%')
       and l.id=md5('vitauto-full-grid-v1/' || l.process_id || '/' ||
                    ltrim(split_part(co.number,'-',3),'0') || '/line')::uuid
     order by l.id for update of l`, [Object.keys(kinds)]);
  let count = 0;
  for (const row of rows) {
    const process = row.process_id as Scenario;
    const status = check && process==='return_internal' && row.process_step===1 ? 'new'
      : check && process==='return_mgr' && row.process_step===2 ? 'to_supplier'
      : documentState(process, row.process_step);
    if (!status) continue;
    const physical = process !== 'cancel_supplier';
    const supplier = kinds[process] === 'supplier';
    if (physical && (!row.source_shipment || !row.nomenclature_id || !(Number(row.quantity) > 0))) {
      throw Error('Нет исходных данных для складского возврата ' + row.number);
    }
    const doc = await db.query(`insert into return_order
      (id,number,date,kind,status,operation,counterparty_id,contract_id,organization_id,
       warehouse_id,author_id,shipment_id,total)
      values (md5('full-grid-return/' || $1::text)::uuid,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::numeric*$14::numeric)
      on conflict (id) do nothing returning id`, [
      row.id,'ДЕМО-ВЗ-'+row.number,row.order_date,kinds[process],status,supplier ? 'purchase' : 'sale',
      supplier ? row.supplier : row.customer_id,supplier ? row.supplier_contract : row.contract_id,
      row.organization_id,row.warehouse_id,row.author_id,physical ? row.source_shipment : null,
      row.quantity,supplier ? row.cost_price : row.sale_price]);
    if (!doc.rowCount) continue;
    await db.query('update line set return_id=$2, version=version+1, updated_at=now() where id=$1',
      [row.id,doc.rows[0].id]);
    if (physical) {
      await db.query("update shipment set status='shipped',version=version+1,updated_at=now() where id=$1 and status='new'",[row.source_shipment]);
      for (const kind of status === 'new' ? ['expense'] : ['expense','return']) {
        await db.query(`insert into stock_move
          (line_id,nomenclature_id,warehouse_id,cell_id,batch_id,kind,quantity,created_at,comment)
          select $1,$2,$3,$4,$5,$6,$7,$8,$9 where not exists
          (select 1 from stock_move where line_id=$1 and kind=$6)`,
          [row.id,row.nomenclature_id,row.warehouse_id,row.cell_id,row.batch_id,kind,row.quantity,row.order_date,row.number]);
      }
      // После передачи поставщику или повторной выдачи клиенту остаток обнуляется.
      if (status === 'closed') await db.query(`insert into stock_move
        (id,line_id,nomenclature_id,warehouse_id,cell_id,batch_id,kind,quantity,created_at,comment)
        values(md5('full-grid-exit/'||$1::text)::uuid,$1::uuid,$2,$3,$4,$5,'expense',$6,$7,$8)
        on conflict(id) do nothing`,[row.id,row.nomenclature_id,row.warehouse_id,row.cell_id,
          row.batch_id,row.quantity,row.order_date,row.number]);
    }
    count++;
  }
  return count;
}

if (import.meta.main) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    const count = await seedReturns(db);
    await db.query('commit');
    console.log(`Добавлено документов возврата: ${count}`);
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally {
    db.release();
    await pool.end();
  }
}
