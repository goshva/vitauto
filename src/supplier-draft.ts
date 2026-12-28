import {pool} from './db.ts';
import type {PoolClient} from 'pg';
import {Problem} from './problem.ts';

export const virtualSupplierCode='VIRTUAL-BUY';
export const physicalSupplier=`cp.is_supplier and not cp.inactive and cp.deleted_at is null
  and cp.code is distinct from '${virtualSupplierCode}'`;

export async function purchaseOrganizations(lineId:string) {
  return (await pool.query<{id:string;name:string;preferred:boolean}>(`
    select o.id,o.name,coalesce(o.id=c.organization_id,false) preferred
    from organization o cross join line l left join customer_order c on c.id=l.customer_order_id
    where l.id=$1 and not o.inactive and o.deleted_at is null order by preferred desc,o.name,o.id`,[lineId])).rows;
}

// Под блокировкой supplier-order-number, после проверки состава.
export async function createSupplierDraft(client:PoolClient,lineId:string,supplierId:string|null,actor:string|null,receiptDate?:string,organizationId?:string) {
  const {rows:[org]}=await client.query(`select o.id from organization o
    cross join line l left join customer_order c on c.id=l.customer_order_id
    where l.id=$1 and o.deleted_at is null and not o.inactive
      and o.id=coalesce($2::uuid,c.organization_id,
        (select min(id::text)::uuid from organization where not inactive and deleted_at is null having count(*)=1))
    for share of o`,[lineId,organizationId]);
  if (!org) throw new Problem(400,'invalid_organization','Выберите действующую организацию для закупки.');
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
             $6, $4, $5)
     returning id`,
    [number, supplierId,lineId,receiptDate,actor,org.id],
  );
  const orderId = head.rows[0]!.id;

  return {number,orderId,organizationId:org.id};
}
