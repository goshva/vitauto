import type { Context } from 'hono';
import { z } from 'zod';
import { pool } from './db.ts';
import { roleOf, userIdOf } from './auth.ts';
import { Problem, problemResponse } from './problem.ts';
import { record } from './audit.ts';
import { uuid } from './domain/uuid.ts';
import { stepAt, canMove } from './domain/step-move.ts';
import { attachmentSchema, saveStepEvidence, documentType } from './step-evidence.ts';
import { lockNomenclatures, addMove } from './stock-moves.ts';
import { assertNoTransfer, scheduleTransfer } from './zone-tasks.ts';
import { notifyStatus } from './notices.ts';
import {mixedLink,mixedSupply,supplyError,syncPurchase} from './mixed-receipt.ts';
import {stepFacts} from './step-evidence.ts';
import {stockQuantity} from './package-quantity';

const input=z.object({
  zoneId:uuid.optional(),
  version:z.number().int().positive(), confirmed:z.literal(true),
  number:z.string().trim().min(1).max(100).refine(n=>!/[\r\n\0]/.test(n)), date:z.iso.date().refine(d=>d>'0000-12-31'),
  packages:z.boolean().optional(),
  quantity:z.string().regex(/^\d{1,8}(?:\.\d{1,3})?$/).refine(q=>Number(q)>0),
  attachment:attachmentSchema.optional(),
});

export async function receiptCard(id:string) {
  const {rows:[row]}=await pool.query(`select coalesce(supply.qty,l.quantity) quantity,l.quantity qty,
    supply.parts,supply.synced,coalesce(supply.qty,l.quantity) buy,
    (select coalesce(sum(case kind when 'reserve' then quantity when 'unreserve' then -quantity else 0 end),0)
     from stock_move where line_id=l.id and nomenclature_id=l.nomenclature_id) held,
    l.process_id,l.process_step,n.name,n.article,r.number,r.posted,l.supplier_order_id,
    n.package_quantity,(select name from unit where id=coalesce(n.package_unit_id,n.unit_id)) unit,
    to_char(r.date,'DD.MM.YYYY') as date,to_char(r.created_at at time zone 'Europe/Moscow','DD.MM.YYYY') as received,
    e.id as file from line l left join nomenclature n on n.id=l.nomenclature_id
    ${mixedSupply}
    left join receipt r on r.id=l.receipt_id and r.deleted_at is null
    left join step_evidence e on e.line_id=l.id and e.document_title='Поступление (УПД)' and e.contents is not null
    where l.id=$1 order by e.created_at desc limit 1`,[id]);
  if(row?.process_id==='mixed_order' && row.process_step===9) row.issue=supplyError(row);
  return row;
}

export function canReceiveLine(role:string) {
  return role==='storekeeper' || role==='admin';
}

export async function receiveLine(c:Context) {
  const actor=userIdOf(c);
  const role=roleOf(c);
  const comment=role==='admin' ? 'Приёмку по УПД подтвердил администратор.' : undefined;
  if (!actor || !canReceiveLine(role))
    return problemResponse(c,new Problem(403,'step_role','Приёмку подтверждает кладовщик или администратор.'));
  const id=uuid.safeParse(c.req.param('id'));
  const parsed=input.safeParse(await c.req.json().catch(()=>null));
  if (!id.success || !parsed.success)
    return problemResponse(c,new Problem(400,'bad_receipt','Укажите номер и дату УПД, фактическое количество и подтвердите приёмку.'));
  const {number,date,attachment,version}=parsed.data;
  if (attachment && !documentType(Buffer.from(attachment.content,'base64')))
    return problemResponse(c,new Problem(400,'bad_file','Выберите PDF, JPEG, PNG или WebP до 5 МБ.'));
  const db=await pool.connect();
  try {
    await db.query('begin');
    const {rows:[l]}=await db.query(`select l.*,so.status as supplier_state from line l
      join supplier_order so on so.id=l.supplier_order_id and so.deleted_at is null and so.counterparty_id=l.supplier_id
      join nomenclature n on n.id=l.nomenclature_id and n.kind='good' and n.deleted_at is null
      where l.id=$1 and not l.deleted and l.operation='sale' and l.version=$2 for update of so,l`,[id.data,version]);
    if (!l || !l.process_id || !l.process_step || !['acceptance','to_stock'].includes(l.status) || !['confirmed','received'].includes(l.supplier_state)
      || !l.supplier_id || l.receipt_id || !stepAt(l.process_id,l.process_step)?.nodes.includes('K1'))
      throw new Problem(409,'receipt_changed','Проверьте шаг K1, товар, заказ поставщику и отсутствие поступления. Обновите карточку.');
    const next=canMove(l.process_id,l.process_step);
    if (!next?.nodes.includes('K2')) throw new Problem(409,'route','Нет перехода K1 → K2.');
    await assertNoTransfer(db,[l.id]);
    await lockNomenclatures(db,[l.nomenclature_id]);
    const {quantity,note}=await stockQuantity(db,l.nomenclature_id,parsed.data.quantity,parsed.data.packages);
    const child=l.process_id==='mixed_order' ? (await db.query(`select b.id,b.quantity,b.cost_price
      from line l join line b on ${mixedLink} where l.id=$1 for update of b`,[l.id])).rows[0] : null;
    if(l.process_id==='mixed_order') {
      const issue=supplyError(await stepFacts(db,l.id));
      if(issue) throw new Problem(409,'mixed_supply',issue);
    }
    if (Number(quantity)!==Number(child?.quantity??l.quantity))
      throw new Problem(409,'quantity','Количество отличается от закупки. Сверьте поставку с УПД. Приход не проведён.');
    if ((await db.query(`select 1 from stock_move m join line x on x.id=m.line_id
      where (x.id=$1 or x.parent_line_id=$1) and m.kind='receipt' limit 1`,[child?.id??l.id])).rowCount)
      throw new Problem(409,'duplicate_receipt','По строке уже есть приход. Сверьте складские движения.');
    const {rows:[cell]}=await db.query(`select c.id,c.zone_id,c.warehouse_id from storage_cell c
      join warehouse_zone z on z.id=c.zone_id join warehouse w on w.id=c.warehouse_id
      where (case when $3::uuid is null then z.code='REC' else z.id=$3 and z.predefined end) and not c.inactive and not w.inactive and not z.inactive and not c.blocked and c.deleted_at is null and z.deleted_at is null and w.deleted_at is null
        and ($1::uuid is null or c.warehouse_id=$1)
      order by (c.id=$2) desc,c.warehouse_id,c.code,c.id limit 1 for share of c,z,w`,[l.warehouse_id,l.cell_id,parsed.data.zoneId??null]);
    if (!cell) throw new Problem(409,'missing_cell','На складе нет доступной ячейки приёмки.');
    const {rows:[receipt]}=await db.query(`insert into receipt
      (number,date,operation,counterparty_id,warehouse_id,zone_id,posted,author_id,total)
      values ($1,$2,'purchase',$3,$4,$5,true,$6,$7::numeric*$8::numeric) returning id`,
      [number,date,l.supplier_id,cell.warehouse_id,cell.zone_id,actor,quantity,child?.cost_price??l.cost_price]);
    const move={lineId:child?.id??l.id,nomenclatureId:l.nomenclature_id,warehouseId:cell.warehouse_id,
      cellId:cell.id,batchId:l.batch_id,quantity,authorId:actor,comment:['УПД '+number,note].filter(Boolean).join(' · ')};
    await addMove(db,{...move,kind:'receipt'});
    await db.query(`update line set receipt_id=$2,warehouse_id=$3,cell_id=$4,zone_id=$5,
      status='to_stock',process_step=$6,version=version+1,updated_at=now() where id=$1`,
      [l.id,receipt.id,cell.warehouse_id,cell.id,cell.zone_id,next.n]);
    if(child) await syncPurchase(db,c,l.id,l.process_step,next.n);
    // Для сборного заказа получение последней позиции завершает заказ поставщику.
    // Остальные строки сохраняют свои шаги и статусы.
    const complete=await db.query(`update supplier_order s set status='received',version=version+1,updated_at=now()
      where s.id=$1 and s.status='confirmed' and not exists (
        select 1 from line x left join receipt r on r.id=x.receipt_id and r.deleted_at is null
        where x.supplier_order_id=s.id and not x.deleted and r.posted is not true)`,[l.supplier_order_id]);
    if (complete.rowCount) await record(c,{entity:'supplier_order',entityId:l.supplier_order_id,
      action:'transition',field:'status',oldValue:'confirmed',newValue:'received',
      details:{receipt:receipt.id}},db,{strict:true});
    const evidence=await saveStepEvidence(db,l.id,l.process_id,l.process_step,['K1'],actor,{receipt:receipt.id},attachment);
    const task=await scheduleTransfer(c,db,l.id,l.process_id,next.n);
    if (!task) throw new Problem(409,'placement','Не удалось создать задание на размещение. Проверьте ячейки и остатки.');
    await record(c,{entity:'receipt',entityId:receipt.id,action:'create',newValue:number,comment,
      details:{date,quantity,lineId:l.id,posted:true}},db,{strict:true});
    await record(c,{entity:'line',entityId:l.id,action:'step',field:'process_step',comment,
      oldValue:String(l.process_step),newValue:String(next.n),details:{process:l.process_id,nodes:['K1'],
        receipt:receipt.id,quantity,evidence,task,confirmed:true,fromStatus:l.status,toStatus:'to_stock'}},db,{strict:true});
    await notifyStatus(l.id,'to_stock',null,db,role);
    await db.query('commit');
    return c.json({receipt:receipt.id,task});
  } catch(e) {
    await db.query('rollback');
    if(e instanceof Problem) return problemResponse(c,e);
    throw e;
  } finally {db.release();}
}
