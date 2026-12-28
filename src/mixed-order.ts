import type {Context} from 'hono';
import {logReserve} from './line-reservation.ts';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {roleOf, actorOf} from './auth.ts';
import {pool} from './db.ts';
import {uuid} from './domain/uuid.ts';
import {processById} from './domain/process-map.ts';
import {createSupplierDraft,physicalSupplier} from './supplier-draft.ts';
import {reserveAvailable} from './reserve.ts';
import {Problem} from './problem.ts';
import {checkLineOrderAuthor} from './domain/document-rights.ts';
import {record} from './audit.ts';
import {notifyStatus} from './notices.ts';

export const mixedBuySchema=z.object({
  stock:z.number().nonnegative(),buy:z.number().positive(),organizationId:uuid.optional(),supplierId:uuid,
  price:z.string().regex(/^\d{1,13}(\.\d{1,2})?$/).refine(v=>Number(v)>0),
  offerId:uuid.nullable(),days:z.number().int().nonnegative().nullable(),
});

export async function mixedSuppliers(part:string) {
  const {rows}=await pool.query(`select cp.id,cp.name,o.id as "offerId",o.price,o.delivery_days days
    from counterparty cp left join supplier_offer o on o.supplier_id=cp.id and o.nomenclature_id=$1
      and o.price>0 and o.deleted_at is null
    where ${physicalSupplier}
    order by o.id is null,o.delivery_days nulls last,o.price,cp.name,cp.id,o.id`,[part]);
  return rows;
}

// Строка, номер заказа и свободный остаток заблокированы вызывающим обработчиком.
export async function buyShortage(db:PoolClient,c:Context,actor:string,id:string,part:string,qty:string,
    choice:z.infer<typeof mixedBuySchema>) {
  const {stock,buy,supplierId,price,offerId,days}=choice;
  const {rowCount}=await db.query(`select 1 from counterparty cp,nomenclature n where cp.id=$1
    and ${physicalSupplier} and n.id=$2 and n.kind='good' and not n.inactive and n.deleted_at is null
    for share of cp,n`,[supplierId,part]);
  if (!rowCount) throw new Problem(409,'supplier_changed','Проверьте поставщика и номенклатуру.');
  if (offerId && !(await db.query(`select 1 from supplier_offer where id=$1 and supplier_id=$2
      and nomenclature_id=$3 and price=$4 and delivery_days is not distinct from $5 and deleted_at is null
      for share`,[offerId,supplierId,part,price,days])).rowCount)
    throw new Problem(409,'offer_changed','Предложение изменилось. Обновите карточку.');
  const step=processById('mixed_order')!.steps.find(s=>s.nodes.includes('M4'))!.n;
  let purchaseLine=id;
  if (stock>0) {
    // Право ПО АВТОРУ ЗАКАЗА (W1-02): распределение создаёт строку дозаказа и меняет
    // коммерческую позицию. Проверка до блокировки номенклатуры и первого движения.
    const denial = await checkLineOrderAuthor(db, actorOf(c), id);
    if (denial) throw denial;
    const split=await reserveAvailable(db,[{id,nomenclature_id:part,quantity:qty,status:'new'}],actor,stock);
    if (split.reservedQty!==stock || split.backorderIds.length!==1)
      throw new Problem(409,'stock_changed','Остаток изменился. Обновите карточку.');
    purchaseLine=split.backorderIds[0]!;
    await logReserve(c,db,id,0,stock,'Частичный резерв смешанного заказа');
    await db.query(`update line b set process_id=l.process_id,process_step=$3,status='ordered',to_order=false,
      internal_order_number=l.internal_order_number,order_date=l.order_date,warehouse_id=l.warehouse_id,
      sale_price=l.sale_price,rrc=l.rrc,coefficient=l.coefficient
      from line l where b.id=$1 and l.id=$2`,[purchaseLine,id,step]);
  }
  const draft=await createSupplierDraft(db,purchaseLine,supplierId,actor,undefined,choice.organizationId);
  if (offerId && days!=null) await db.query(`update supplier_order set receipt_date=
    (now() at time zone 'Europe/Moscow')::date+$2::int where id=$1`,[draft.orderId,days]);
  const linked=await db.query(`update line set supplier_order_id=$2,supplier_id=$3,supplier_offer_id=$4,cost_price=$5
    where id=$1 and supplier_order_id is null and quantity=$6`,[purchaseLine,draft.orderId,supplierId,offerId,price,buy]);
  if (!linked.rowCount) throw new Problem(409,'order_changed','Изменились количество или закупка. Обновите карточку.');
  const details={...choice,sourceLine:id,lineId:purchaseLine,process:'mixed_order',orderId:draft.orderId};
  await record(c,{entity:'supplier_order',entityId:draft.orderId,action:'create',newValue:draft.number,details},db,{strict:true});
  if (stock>0) {
    await record(c,{entity:'line',entityId:purchaseLine,action:'create',field:'process_step',newValue:step,details},db,{strict:true});
    await record(c,{entity:'line',entityId:id,action:'update',field:'quantity',oldValue:qty,newValue:stock,details},db,{strict:true});
    await notifyStatus(purchaseLine,'ordered',null,db,roleOf(c));
  }
  return {lineId:purchaseLine,number:draft.number,stock,buy};
}
