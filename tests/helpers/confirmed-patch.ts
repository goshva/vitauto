import { request } from './request.ts';
import { pool } from '../../src/db.ts';

/** Запрос администратора с явно подтверждённым изменением актуальной версии. */
export async function confirmedPatch(url: string, body: {field: string; value: unknown}) {
  const {rows:[line]} = await pool.query('select version from line where id=$1',[url.split('/').pop()]);
  const res = await request(url, {
    method:'PATCH', headers:{'content-type':'application/json','if-match':String(line.version)},
    body:JSON.stringify({...body,confirmed:true}),
  });
  return {status:res.status,body:await res.json() as Record<string,unknown>};
}
