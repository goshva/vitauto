import type {PoolClient} from 'pg';
import {Problem} from './problem.ts';

export const virtualSupplierCode='VIRTUAL-BUY';
export const physicalSupplier=`cp.is_supplier and not cp.inactive and cp.deleted_at is null
  and cp.code is distinct from '${virtualSupplierCode}'`;

// Под блокировкой supplier-order-number, после проверки состава.
export async function createSupplierDraft(client:PoolClient,lineId:string,supplierId:string|null,actor:string|null,receiptDate?:string) {
  if (supplierId && (await client.query('select 1 from counterparty where id=$1 and code=$2 for share',
      [supplierId,virtualSupplierCode])).rowCount)
    throw new Problem(409,'virtual_supplier','Этот поставщик предназначен для виртуальной закупки на этапе M13.');
  const seq = await client.query<{ n: string }>(
    `select (coalesce(max(nullif(regexp_replace(number, '\\D', '', 'g'), '')::bigint), 0) + 1)::text as n
       from supplier_order where number like 'ЗП-%' and deleted_at is null`,
  );
  const number = `ЗП-${String(seq.rows[0]!.n).padStart(4, '0')}`;

  const head = await client.query<{ id: string }>(
    `insert into supplier_order (number, status, operation, counterparty_id, customer_order_id,
                                 organization_id, receipt_date, author_id)
     values ($1, 'new', 'purchase', $2,
             (select customer_order_id from line where id = $3 and not deleted),
             '55555555-5555-5555-5555-555555555501', $4, $5)
     returning id`,
    [number, supplierId,lineId,receiptDate,actor],
  );
  const orderId = head.rows[0]!.id;

  return {number,orderId};
}
