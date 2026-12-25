import type { PoolClient } from 'pg';
import { pool } from './db.ts';
import { uuid } from './domain/uuid.ts';

export interface OrderCustomer {
  id: string;
  name: string;
  full_name: string | null;
  inn: string | null;
  code: string | null;
  contracts: {id:string; title:string}[];
}

const active = 'c.is_customer and not c.inactive and c.deleted_at is null';
const belongs = `d.counterparty_id=c.id and d.deleted_at is null and not d.inactive
  and (d.kind='customer' or d.kind is null)`;

export async function orderCustomers(db: PoolClient | typeof pool = pool) {
  const {rows} = await db.query<OrderCustomer>(`
    select c.id,c.name,c.full_name,c.inn,c.code,
      coalesce(json_agg(json_build_object('id',d.id,'title',
        concat_ws(' · ',nullif(d.name,''),coalesce(nullif(d.contract_no,''),d.code,d.id::text),
                  to_char(d.contract_date,'DD.MM.YYYY')))
        order by d.contract_date desc nulls last,d.name,d.id)
        filter (where d.id is not null),'[]') as contracts
    from counterparty c left join contract d on ${belongs}
    where ${active}
    group by c.id order by c.name,c.id`);
  return rows;
}

export async function selectedContract(db: PoolClient, customer: string, contract: string) {
  if (!uuid.safeParse(customer).success) return null;
  if (!contract) {
    const {rowCount}=await db.query(`select 1 from counterparty c where ${active} and c.id=$1 for share`,[customer]);
    return rowCount ? {organization_id:null} : null;
  }
  if (!uuid.safeParse(contract).success) return null;
  const {rows} = await db.query<{organization_id:string|null}>(`
    select d.organization_id from counterparty c join contract d on ${belongs}
    where ${active} and c.id=$1 and d.id=$2 for share of c,d`,[customer,contract]);
  return rows[0] ?? null;
}
