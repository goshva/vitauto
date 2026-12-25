import type { PoolClient } from 'pg';
import { Problem } from './problem';

// All balances, order quantities and reservations use base units. Convert only on input.
export async function stockQuantity(db:PoolClient,id:string,input:string,packages=false,release=false) {
  const {rows:[p]}=await db.query(`select n.stock_enabled,n.divisible,n.package_quantity,u.name unit
    from nomenclature n left join unit u on u.id=coalesce(n.package_unit_id,n.unit_id)
    where n.id=$1 and n.deleted_at is null for share of n`,[id]);
  if(!p) throw new Problem(400,'bad_request','Товар не найден.','nomenclatureId');
  if(!p.stock_enabled && !release) throw new Problem(409,'stock_disabled','Товар не используется на складе.');
  const raw=input.trim().replace(',','.');
  if(!/^\d{1,12}(\.\d{1,3})?$/.test(raw) || Number(raw)<=0)
    throw new Problem(400,'bad_request','Укажите положительное количество с точностью до 0,001.','quantity');
  if(!packages) return {quantity:raw,note:null,divisible:p.divisible};
  if(!p.divisible || !p.package_quantity || !Number.isInteger(Number(raw)))
    throw new Problem(400,'package','Укажите целое число упаковок товара с фасовкой.','quantity');
  const scaled=BigInt(raw.split('.')[0]!) * BigInt(p.package_quantity.replace('.',''));
  if(scaled>999999999999999n) throw new Problem(400,'quantity','Слишком большое количество.','quantity');
  const quantity=(scaled/1000n)+'.'+String(scaled%1000n).padStart(3,'0');
  return {quantity,note:raw+' уп. × '+p.package_quantity+' '+p.unit,divisible:true};
}
