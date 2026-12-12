import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import customers from './seed/moscow-customers.json' with { type: 'json' };
import { pool } from '../src/db.ts';

// Источник: «Заказчики Москвы по Округам 04-09-2026 ВИТ.xlsx», Лист1.
// Организация идентифицируется по ИНН. Для повторов сохраняются все округа.
export async function seedMoscowCustomers(db: PoolClient) {
  await db.query("select pg_advisory_xact_lock(hashtext('moscow-customers-v1'))");
  const result = [];
  for (const { inn, name, districts } of customers) {
    const existing = await db.query<{ id: string; is_customer: boolean; inactive: boolean }>(
      'select id,is_customer,inactive from counterparty where inn=$1 and deleted_at is null', [inn]);
    if (existing.rows.length > 1 || existing.rows.some(c => !c.is_customer || c.inactive)) {
      throw Error('Конфликт справочника заказчиков для ИНН ' + inn);
    }
    let customer = existing.rows[0]?.id;
    if (!customer) {
      const inserted = await db.query<{id:string}>(
        `insert into counterparty(code,name,inn,is_customer,comment)
         values ($1,$2,$3,true,$4) returning id`,
        ['МСК-'+inn,name,inn,'Округ: '+districts.join(', ')]);
      customer = inserted.rows[0]!.id;
    }
    result.push({ customer, inn, name });
  }
  return result;
}

export function customerForOrder(list: Awaited<ReturnType<typeof seedMoscowCustomers>>, key: string) {
  const index = createHash('sha256').update('order-customer-v1/' + key).digest().readUInt32BE();
  return list[index % list.length]!;
}

if (import.meta.main) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    const list = await seedMoscowCustomers(db);
    await db.query('commit');
    console.log(`Московские заказчики: ${list.length}`);
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally {
    db.release();
    await pool.end();
  }
}
