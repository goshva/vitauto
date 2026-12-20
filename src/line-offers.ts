import {checkLineOrderAuthor} from './domain/document-rights.ts';
import {actorOf} from './auth.ts';
import { Hono } from 'hono';
import { physicalSupplier } from './supplier-draft.ts';
import { z } from 'zod';
import { uuid } from './domain/uuid.ts';
import { pool } from './db.ts';
import { record } from './audit.ts';
import { guard } from './auth.ts';
import { Problem, problemResponse } from './problem.ts';

export const lineOffers = new Hono();
const path='/ui/lines/:id/offers';
const input=z.object({
  supplierId:uuid,version:z.number().int().positive(),
  price:z.string().trim().regex(/^\d{1,13}([.,]\d{1,2})?$/).transform(v=>v.replace(',','.')).refine(v=>Number(v)>0),
  days:z.number().int().min(0).max(9999),
});

lineOffers.get(path,async c=>{
  const denied=guard(c,'purchase.create');
  if (denied) return problemResponse(c,denied);
  if (!uuid.safeParse(c.req.param('id')).success) return c.notFound();
  const {rows}=await pool.query(`select id,name,inn from counterparty cp
    where ${physicalSupplier} order by name,id`);
  return c.json({suppliers:rows});
});

lineOffers.post(path,async c=>{
  const denied=guard(c,'purchase.create');
  if (denied) return problemResponse(c,denied);
  const id=uuid.safeParse(c.req.param('id'));
  const data=input.safeParse(await c.req.json().catch(()=>null));
  if (!id.success || !data.success) return c.json({message:'Проверьте поставщика, цену и срок поставки.'},400);
  const {supplierId,price,days,version}=data.data;
  const db=await pool.connect();
  try {
    await db.query('begin');
    const denied=await checkLineOrderAuthor(db,actorOf(c),id.data);
    if(denied) throw denied;
    const {rows:[line]}=await db.query(`select l.nomenclature_id,l.supplier_id,l.supplier_offer_id,l.cost_price
      from line l join nomenclature n on n.id=l.nomenclature_id and n.kind='good' and not n.inactive and n.deleted_at is null
      where l.id=$1 and l.version=$2 and not l.deleted and l.operation='sale'
        and l.status in ('new','in_work','ordered') and l.supplier_order_id is null
      for update of l for share of n`,[id.data,version]);
    if (!line) throw new Problem(409,'changed','Строка изменилась или недоступна для закупки. Обновите список.');
    const supplier=await db.query(`select id from counterparty cp where id=$1 and ${physicalSupplier} for share`,[supplierId]);
    if (!supplier.rowCount) throw new Problem(400,'supplier','Выберите действующего поставщика из справочника.');

    // Одинаковое предложение можно выбрать в нескольких строках без дублирования.
    await db.query('select pg_advisory_xact_lock(hashtext($1))',['offer:'+line.nomenclature_id]);
    const args=[line.nomenclature_id,supplierId,price,days];
    let offer=(await db.query(`insert into supplier_offer(nomenclature_id,supplier_id,price,delivery_days)
      values ($1,$2,$3,$4) on conflict do nothing returning id`,args)).rows[0];
    if (offer) {
      await record(c,{entity:'supplier_offer',entityId:offer.id,action:'create',
        details:{nomenclatureId:line.nomenclature_id,supplierId,price,days}},db,{strict:true});
    } else {
      offer=(await db.query(`select id from supplier_offer where nomenclature_id=$1 and supplier_id=$2
        and price=$3 and delivery_days=$4 and deleted_at is null for share`,args)).rows[0];
      if (!offer) throw new Problem(409,'offer_changed','Предложение изменилось. Обновите список.');
    }
    await db.query(`update line set supplier_offer_id=$2,supplier_id=$3,cost_price=$4,
      version=version+1,updated_at=now() where id=$1`,[id.data,offer.id,supplierId,price]);
    await record(c,{entity:'line',entityId:id.data,action:'update',field:'supplier_offer_id',
      oldValue:line.supplier_offer_id,newValue:offer.id,details:{before:line,supplierId,price,days}},db,{strict:true});
    await db.query('commit');
    return c.json({offerId:offer.id});
  } catch (error) {
    await db.query('rollback');
    if (error instanceof Problem) return problemResponse(c,error);
    throw error;
  } finally {db.release();}
});
