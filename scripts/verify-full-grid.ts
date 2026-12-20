// Проверка исходных снимков после сида, до ручного перемещения строк.
import assert from 'node:assert/strict';
import { pool } from '../src/db.ts';
import { PROCESSES } from '../src/domain/process-map.ts';
import { stepAt } from '../src/domain/step-move.ts';

const client = await pool.connect();
try {
  await client.query('begin isolation level repeatable read read only');
  const { rows } = await client.query(`
    select l.*, co.number, so.customer_order_id as purchase_order_owner,
           sh.customer_order_id as shipment_owner, i.status as invoice_status
      from line l join customer_order co on co.id=l.customer_order_id
      left join supplier_order so on so.id=l.supplier_order_id
      left join shipment sh on sh.id=l.shipment_doc_id
      left join invoice i on i.supplier_order_id=so.id and i.kind='incoming' and i.deleted_at is null
     where co.number like 'ПОЛН-%' and l.process_id is not null and not l.deleted
       and l.operation='sale' and l.norm_hours is null`);
  const check=!!(await client.query("select 1 from customer_order where id=md5('vitauto-csv-HAPPY-1')::uuid")).rowCount;
  const snapshots = new Map(rows.map(row => [row.number, row]));
  assert.equal(rows.length, PROCESSES.reduce((n, p) => n + p.steps.length, 0));
  for (const process of PROCESSES) {
    const historicalShipment = ['return','return_mgr','return_internal'].includes(process.id);
    const nodes = new Set<string>();
    for (const step of process.steps) {
      const number = `ПОЛН-${process.id}-${String(step.n).padStart(2,'0')}`;
      const row = snapshots.get(number);
      for (const node of step.nodes) nodes.add(node);
      assert.ok(row, number);
      assert.equal(row.process_step, step.n, number);
      const expected=check && step.nodes.includes('K5') ? 'ready_to_ship'
        : check && process.id==='delivery_split' && step.nodes.includes('M7') ? 'shipped'
        : stepAt(process.id,step.n)!.status;
      assert.equal(row.status,expected,number);
      assert.equal(row.purchase_order_owner, nodes.has('M4') || process.id === 'return_mgr' ? row.customer_order_id : null, number);
      assert.equal(row.shipment_owner, historicalShipment || nodes.has('M12') ? row.customer_order_id : null, number);
      assert.equal(Boolean(row.receipt_id), nodes.has('K1'), number);
      assert.equal(Boolean(row.work_order_id), nodes.has('G1') ||
        (check && process.steps[step.n]?.nodes.includes('G1')===true), number);
      const earlySignature=check && step.nodes.includes('M12') && process.steps[step.n]?.nodes.includes('M15')===true;
      assert.equal(row.signed_original, earlySignature || nodes.has('M15') && Boolean(row.shipment_doc_id), number);
      const invoice = nodes.has('M7') ? 'paid' : nodes.has('P1') ? 'sent' : nodes.has('M4') ? 'draft' : null;
      assert.equal(row.invoice_status, invoice, number);
    }
  }
  const balance = await client.query(`
    select on_hand::float8, reserved::float8, (on_hand-reserved)::float8 as available from stock_balance
    join batch on batch.id=batch_id where batch_no='ПОЛН-happy-09'`);
  assert.deepEqual(balance.rows, [{on_hand:12,reserved:1,available:11}]);
  const invalid = await client.query(`
    select batch_no from stock_balance join batch on batch.id=batch_id where batch_no like 'ПОЛН-%'
      and (reserved<0 or on_hand<reserved)`);
  assert.deepEqual(invalid.rows, []);
  console.log(`Проверено снимков: ${rows.length}. Контрольный остаток: 12 / 1 / 11.`);
} finally {
  await client.query('rollback');
  client.release();
  await pool.end();
}
