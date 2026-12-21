import type {PoolClient} from 'pg';
import {readOrder} from '../src/import-book.ts';
import {insertImportedRows} from '../src/import-persist.ts';

export async function seedHappyCsv(db:PoolClient) {
  const file=new File([await Bun.file(new URL('./seed/HAPPY-1.csv',import.meta.url)).text()],'HAPPY-1.csv');
  const {rows,errors}=await readOrder(file,'');
  if (errors.length || !rows.length || rows.some(r=>!r.article || r.clientNumber!=='HAPPY-1'))
    throw Error('Ошибка HAPPY-1.csv '+errors.join(' '));
  const customer='66666666-6666-6666-6666-666666666601';
  const contract='ee000000-0000-0000-0000-000000000003';
  const manager='11111111-aaaa-1111-1111-111111111102';
  const {rows:[order]}=await db.query(`insert into customer_order
    (id,number,client_order_number,operation,counterparty_id,contract_id,organization_id,author_id,total)
    values(md5('vitauto-csv-HAPPY-1')::uuid,'HAPPY-1','HAPPY-1','sale',$1,$2,
      '55555555-5555-5555-5555-555555555501',$3,0) on conflict(id) do nothing returning id`,[customer,contract,manager]);
  if (!order) return;
  await insertImportedRows(db,rows,order.id,'HAPPY-1',customer,contract,manager,true,1);
}
