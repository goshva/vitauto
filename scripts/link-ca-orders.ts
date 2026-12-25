import { pool } from '../src/db';
import { processById } from '../src/domain/process-map';
import { noActiveMovements } from '../src/line-reservation';

const db = await pool.connect();
try {
  await db.query('begin isolation level repeatable read');
  const {rows} = await db.query(`select l.id,l.process_id,l.process_step,f.fact_article,
      array(select n.id from nomenclature n where n.deleted_at is null and not n.inactive
        and n.kind='good' and catalog_fold(trim(n.article))=catalog_fold(trim(f.fact_article)) limit 2) hits
    from line l join line_fact f using(id)
    join customer_order co on co.id=l.customer_order_id and co.deleted_at is null
    where l.nomenclature_id is null and not l.deleted and l.status='new' and l.operation='sale'
      and nullif(trim(f.fact_article),'') is not null and l.supplier_order_id is null
      and l.supplier_offer_id is null and l.receipt_id is null and l.shipment_doc_id is null
      and ${noActiveMovements('l')} and not exists(select from line b where b.parent_line_id=l.id and not b.deleted)
    order by l.id for update of l,f`);
  const eligible = rows.filter(r=>processById(r.process_id)?.steps.some(s=>s.n===r.process_step && s.nodes.includes('M2')));
  const unique = eligible.filter(r=>r.hits.length===1);
  console.log({eligible:eligible.length,unique:unique.length,ambiguous:eligible.filter(r=>r.hits.length>1).length});
  if (Bun.argv.includes('--apply')) {
    const trace = crypto.randomUUID();
    for (const r of unique) {
      await db.query(`update line set nomenclature_id=$2,version=version+1,updated_at=now()
        where id=$1 and nomenclature_id is null`,[r.id,r.hits[0]]);
      await db.query(`insert into audit_log(entity,entity_id,action,field,new_value,trace_id,details)
        values('line',$1,'update','nomenclature_id',$2,$3,$4)`,
        [r.id,r.hits[0],trace,{node:'M2',source:'link-ca-orders',exactArticle:r.fact_article}]);
    }
    await db.query('commit');
    console.log({linked:unique.length,trace});
  } else await db.query('rollback');
} catch (error) {
  await db.query('rollback');
  throw error;
} finally { db.release(); await pool.end(); }
