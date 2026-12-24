import { pool } from '../../src/db.ts';
import { request } from './request.ts';

export async function uploadCsv(csv: string, customerId = '66666666-6666-6666-6666-666666666601') {
  const { rows: [contract] } = await pool.query(
    "insert into contract(name,counterparty_id,kind) values ('Договор для CSV',$1,'customer') returning id",
    [customerId],
  );
  const body = new FormData();
  body.set('customerId', customerId);
  body.set('contractId', contract.id);
  body.set('workbook', new File([csv], 'order.csv'));
  return request('/ui/lines/paste', { method: 'POST', body });
}
