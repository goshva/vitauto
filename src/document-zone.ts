import type {PoolClient} from 'pg';
import {Problem} from './problem.ts';

export async function zoneCells(db:PoolClient,zone:string,warehouse:string|null){
  const {rows}=await db.query<{id:string;warehouse_id:string}>(`
    select c.id,c.warehouse_id from storage_cell c
    join warehouse_zone z on z.id=c.zone_id join warehouse w on w.id=c.warehouse_id
    where z.id=$1 and z.predefined and ($2::uuid is null or w.id=$2)
      and not z.inactive and not c.inactive and not c.blocked and not w.inactive
      and z.deleted_at is null and c.deleted_at is null and w.deleted_at is null
    order by c.code,c.id for share of c,z,w`,[zone,warehouse]);
  if(!rows.length)throw new Problem(409,'invalid_zone','В зоне нет доступных ячеек этого склада.');
  return rows;
}
