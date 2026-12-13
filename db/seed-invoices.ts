import type { PoolClient } from 'pg';
import { pool } from '../src/db.ts';
import { PROCESSES } from '../src/domain/process-map.ts';

// Каждый заказ ПОЛН — отдельный снимок процесса. Счёт относится к его заказу поставщику.
export async function seedInvoices(db: PoolClient) {
  await db.query("select pg_advisory_xact_lock(hashtext('full-grid-invoices-v1'))");
  let inserted = 0;
  for (const process of PROCESSES) {
    const payment = process.steps.find(step => step.nodes.includes('M7'));
    const processing = process.steps.find(step => step.nodes.includes('P1'));
    const purchase = process.steps.find(step => step.nodes.includes('M4'));
    if (!payment || !processing || !purchase) continue;
    for (const step of process.steps.filter(step => step.n >= purchase.n)) {
      const status = step.n >= payment.n ? 'paid' : step.n >= processing.n ? 'sent' : 'draft';
      const result = await db.query(
        `insert into invoice (id, number, date, kind, status, supplier_order_id, counterparty_id,
                             organization_id, amount, paid_at, comment)
         select distinct md5('full-grid-invoice/' || so.id::text)::uuid, 'СЧ-' || so.number,
                so.date, 'incoming', $3::text, so.id, so.counterparty_id, so.organization_id,
                so.total, case when $3 = 'paid' then so.date end,
                co.number || ' · ' || $4::text
           from line l join supplier_order so on so.id=l.supplier_order_id and so.deleted_at is null
           join customer_order co on co.id=l.customer_order_id and co.id=so.customer_order_id
          where l.operation='sale' and l.norm_hours is null and l.process_id=$1 and l.process_step=$2 and not l.deleted and co.deleted_at is null
            and co.number like ('ПОЛН-' || $1 || '-%') and so.number='ЗП-' || co.number
            and so.total > 0 and not exists (select 1 from invoice i where
                i.supplier_order_id=so.id and i.kind='incoming' and i.deleted_at is null)
         on conflict (id) do nothing`, [process.id, step.n, status, step.titles.join(' / ')]);
      inserted += result.rowCount ?? 0;
    }
  }
  return inserted;
}

if (import.meta.main) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    const count = await seedInvoices(db);
    await db.query('commit');
    console.log(`Добавлено счетов по заказам ПОЛН: ${count}`);
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally {
    db.release();
    await pool.end();
  }
}
