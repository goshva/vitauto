import type { PoolClient } from 'pg';
export { warehouseZone as demoZone, storageZone } from '../src/domain/warehouse-zone.ts';

export const demoWarehouse = '44444444-4444-4444-4444-444444444401';

export async function demoCells(db: PoolClient) {
  const { rows } = await db.query<{code:string; zone_id:string; cell_id:string}>(`
    select distinct on (z.code) z.code,z.id as zone_id,c.id as cell_id
      from warehouse_zone z join storage_cell c on c.zone_id=z.id
     where c.warehouse_id=$1 and z.deleted_at is null and c.deleted_at is null and not c.blocked
     order by z.code,c.code,c.id`, [demoWarehouse]);
  const cells = new Map(rows.map(r => [r.code, r]));
  return (code: string) => {
    const cell = cells.get(code);
    if (!cell) throw Error('Нет доступной ячейки в зоне ' + code);
    return cell;
  };
}
