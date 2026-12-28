import type {PoolClient} from 'pg';
import type { Context } from 'hono';
import { uuid } from './domain/uuid.ts';
import { z } from 'zod';
import { pool } from './db.ts';
import { roleOf, userIdOf } from './auth.ts';
import { record } from './audit.ts';
import { Problem, problemResponse } from './problem.ts';
import { attachmentSchema, documentType, saveStepEvidence } from './step-evidence.ts';
import { assertNoTransfer } from './zone-tasks.ts';
import { notifyStatus } from './notices.ts';
import { canMove, stepAt } from './domain/step-move.ts';

import { latestReview } from './line-tasks.ts';
import { virtualSupplierCode } from './supplier-draft.ts';

const cardSql = `select l.id,l.version,l.status,l.process_step,l.quantity,l.cost_price,l.supplier_id,l.supplier_order_id,
  round(l.quantity*l.cost_price,2) as total,n.article,n.name,cp.name as supplier,
  review.decision,review.comment,e.id as file,
  (l.process_step=4 and l.status='ordered' and coalesce(l.cost_price,0)=0
    and exists (select 1 from supplier_order so where so.id=l.supplier_order_id
      and so.counterparty_id=l.supplier_id and so.deleted_at is null and so.status in ('new','confirmed'))
  ) as "missingLinkedPrice"
  from line l left join lateral (${latestReview}) review on true
  left join nomenclature n on n.id=l.nomenclature_id and n.deleted_at is null
  left join counterparty cp on cp.id=l.supplier_id and cp.deleted_at is null and cp.is_supplier
  left join step_evidence e on e.line_id=l.id and e.process_id=l.process_id
    and e.process_step=5 and e.document_title='Подтверждённый чек' and e.contents is not null
  where l.id=$1 and not l.deleted and l.operation='sale' and l.process_id='virtual_buy'
    and l.process_step in (4,5)`;

export async function virtualCard(id:string,role:string) {
  if (!['admin','manager'].includes(role)) return null;
  const {rows:[row]}=await pool.query(cardSql,[id]);
  if (row?.process_step===4 && row.status==='ordered' && !row.supplier_order_id &&
      (role==='admin' ? row.decision!=='return' : row.decision!=='submit')) {
    row.suppliers=(await pool.query(`select id,name,code=$1 as virtual from counterparty
      where is_supplier and not inactive and deleted_at is null
      order by virtual desc nulls last,name,id`,[virtualSupplierCode])).rows;
  }
  if (row) row.missingLinkedPrice = row.missingLinkedPrice && role==='admin' && row.decision!=='return';
  return row ? {...row,admin:role==='admin',file:role==='admin'?row.file:null} : null;
}

const input=z.object({
  version:z.number().int().positive(),confirmed:z.literal(true),
  decision:z.enum(['submit','return','approve']),
  purchase:z.object({supplierId:uuid,price:z.string().trim().regex(/^\d{1,13}([.,]\d{1,2})?$/)
    .transform(v=>v.replace(',','.')).refine(v=>Number(v)>0)}).optional(),
  comment:z.string().trim().max(500).default(''),attachment:attachmentSchema.optional(),
});

export async function virtualDecision(c:Context) {
  const id=uuid.safeParse(c.req.param('id'));
  const parsed=input.safeParse(await c.req.json().catch(()=>null));
  if (!id.success || !parsed.success)
    throw new Problem(400,'invalid_review','Проверьте данные и подтвердите действие.');
  const db=await pool.connect();
  try {
    await db.query('begin');
    const result=await applyVirtualDecision(c,db,id.data,parsed.data);
    await db.query('commit');
    return c.json(result);
  } catch(e) {
    await db.query('rollback');
    if (e instanceof Problem) return problemResponse(c,e);
    throw e;
  } finally {db.release();}
}

export async function applyVirtualDecision(c:Context,db:PoolClient,lineId:string,data:z.infer<typeof input>,batch=false){
  const actor=userIdOf(c),role=roleOf(c);
  const {version,decision,comment,attachment,purchase}=data;
  const approve=decision==='approve';
  if (!actor || role!==(decision==='submit'?'manager':'admin'))
    throw new Problem(403,'step_role','Действие недоступно для вашей роли.');
  if (decision==='return' && !comment)
    throw new Problem(400,'reason_required','Укажите причину возврата менеджеру.');
  if (attachment && (!approve || !documentType(Buffer.from(attachment.content,'base64'))))
    throw new Problem(400,'bad_file','При подтверждении можно приложить чек в формате PDF, JPEG, PNG или WebP до 5 МБ.');
  const {rows:[l]}=await db.query(cardSql+' for update of l',[lineId]);
  const next=canMove('virtual_buy',l?.process_step ?? 0);
  if (!l || l.version!==version || l.status!=='ordered' || !next?.nodes.includes('A3') ||
      !stepAt('virtual_buy',l.process_step)?.nodes.includes('M13') || l.file)
    throw new Problem(409,'version_conflict','Строка изменилась. Откройте карточку заново.');
  if(batch && approve && l.decision!=='submit')
    throw new Problem(409,'not_submitted','Дождитесь передачи всех выбранных строк менеджером.');
  if (decision==='submit' ? l.decision==='submit' : l.decision==='return')
    throw new Problem(409,'already_sent','Заявка уже передана. Дождитесь ответа.');
  await assertNoTransfer(db,[l.id]);
  // У связанного заказа можно только заполнить отсутствующую цену строки на M13.
  const fillPrice = approve && l.missingLinkedPrice && purchase?.supplierId===l.supplier_id;
  if (purchase && (decision==='return' || (l.supplier_order_id && !fillPrice)))
    throw new Problem(409,'locked_purchase','Изменение закупки недоступно.');
  const before={supplierId:l.supplier_id,supplier:l.supplier,costPrice:l.cost_price,total:l.total};
  if (decision!=='return') {
    const {rows:[supplier]}=await db.query(`select id,name from counterparty where id=$1
      and is_supplier and not inactive and deleted_at is null for share`,[purchase?.supplierId ?? l.supplier_id]);
    if (!supplier) throw new Problem(409,'incomplete_purchase','Выберите действующего поставщика.');
    l.supplier=supplier.name;
    if (purchase && fillPrice) {
      const {rows:[updated]}=await db.query(`update line set cost_price=$2
        where id=$1 returning cost_price,round(quantity*cost_price,2) as total`,[l.id,purchase.price]);
      Object.assign(l,updated);
    } else if (purchase) {
      const {rows:[updated]}=await db.query(`update line set supplier_id=$2,cost_price=$3,
        supplier_offer_id=case when supplier_id=$2 and cost_price=$3 then supplier_offer_id end
        where id=$1 returning supplier_id,cost_price,round(quantity*cost_price,2) as total`,
        [l.id,supplier.id,purchase.price]);
      Object.assign(l,updated);
    }
  }
  if (decision!=='return' && (!l.name || !l.supplier || !(Number(l.quantity)>0) || !(Number(l.total)>0)))
    throw new Problem(409,'incomplete_purchase','Проверьте деталь, поставщика, количество и себестоимость.');
  const evidence=approve ? await saveStepEvidence(db,l.id,'virtual_buy',next.n,next.nodes,actor,{},attachment) : [];
  const step=approve ? next.n : l.process_step;
  const status=approve ? next.status : l.status;
  await db.query('update line set process_step=$2,status=$3,version=version+1,updated_at=now() where id=$1',
    [l.id,step,status]);
  await record(c,{entity:'line',entityId:l.id,action:approve?'step':'update',
    field:approve?'process_step':'virtual_review',oldValue:approve?l.process_step:l.decision,
    newValue:approve?step:decision,comment,details:{process:'virtual_buy',decision,evidence,
      fromStatus:l.status,toStatus:status,article:l.article,supplier:l.supplier,quantity:l.quantity,
      supplierId:l.supplier_id,costPrice:l.cost_price,total:l.total,before}},db,{strict:true});
  if (approve) await notifyStatus(l.id,status,null,db,role);
  await db.query('delete from line_selection where actor_id=$1 and line_id=$2',[actor,l.id]);
  return {step,status,decision};
}
