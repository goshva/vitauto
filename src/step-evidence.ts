import { incomingRequest,latestReview } from './line-tasks.ts';
import {mixedSupply,linkedPurchase} from './mixed-receipt.ts';
import { savePicking } from './picking.ts';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { Problem } from './problem.ts';
import { stepDocuments } from './domain/step-documents.ts';

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const attachmentSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  content: z.string().min(4).max(4 * Math.ceil(MAX_FILE_BYTES / 3)).base64(),
});

export async function saveStepEvidence(client: PoolClient, lineId: string, process: string, step: number,
  nodes: string[], actor: string, facts: Record<string,string|null>, file?: z.infer<typeof attachmentSchema>, sharedId?:string) {
  if (nodes.includes('M9') || nodes.includes('K3'))
    return savePicking(client,lineId,process,step,actor,nodes.includes('K3'),file);
  const required = stepDocuments(nodes,process==='cancel_supplier' && !facts.return);
  if (process === 'virtual_buy' && nodes.includes('A3') && file)
    required.push({ title:'Подтверждённый чек', link:undefined });
  if (!required.length) return [];
  const ids = [];
  for (const { title, link } of required) {
    const reference = link && facts[link];
    if (!reference && !file) throw new Problem(409, 'document_required',
      `Для завершения шага ${step} требуется документ «${title}». Приложите файл или свяжите документ со строкой.`);
    const bytes = file && !sharedId ? Buffer.from(file.content, 'base64') : null;
    if (bytes && bytes.length > MAX_FILE_BYTES) throw new Problem(413, 'file_size', 'Размер файла превышает 5 МБ.');
    const saved = await client.query<{ id: string }>(
      `insert into step_evidence(line_id,process_id,process_step,document_title,actor_id,reference,filename,contents)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [lineId,process,step,title,actor,sharedId ? 'evidence:'+sharedId : file ? null : reference,sharedId ? null : file?.filename,bytes]);
    ids.push(saved.rows[0]!.id);
  }
  return ids;
}

export async function stepFacts(client: Pick<PoolClient, "query">, lineId: string) {
  return (await batchFacts(client,[lineId]))[0] ?? {};
}

export async function batchFacts(client: Pick<PoolClient, "query">, ids:string[]) {
  const params:unknown[]=[ids];
  const { rows } = await client.query<Record<string, string | null>>(
    `select l.id, ${incomingRequest(params)}::text as intake,
            case when ${linkedPurchase} then l.parent_line_id end as paired_sale,
            supply.parts::text parts,supply.synced::text synced,coalesce(supply.qty,l.quantity)::text buy,
            exists(select 1 from zone_task t where t.line_id=l.id and t.done_at is null)::text as pending,
            case when l.process_id='virtual_buy' then (select decision from (${latestReview}) v) end virtual_review,
            so.status supplier_state, sh.status shipment_state, sh.number shipment_number, ret.status return_state,
            case when l.process_id='return_mgr' and exists(
              select 1 from return_order peer join return_item ri on ri.return_id=peer.id and ri.line_id=l.id
              where peer.source_return_id=ret.id and peer.kind='supplier' and peer.deleted_at is null)
              then 'supplier' else ret.kind end return_kind, wo.status work_state, rc.posted::text posted,
            l.operation, l.quantity::text qty, l.nomenclature_id part, n.kind item_kind, l.supplier_id vendor,
            l.supplier_order_id order_id, so.number order_number, n.name item, n.article,
            case when l.process_id='mixed_order' and l.operation='sale' and l.process_step=3 then
              (select s.number from line b join supplier_order s on s.id=b.supplier_order_id
                where b.parent_line_id=l.id and b.operation='purchase' and not b.deleted
                  and b.nomenclature_id=l.nomenclature_id and s.status<>'cancelled' and s.deleted_at is null
                order by s.created_at desc limit 1) end child_order,
            case when l.process_id='mixed_order' and l.operation='sale' and l.process_step in (4,11,12) then
              (select b.id from line_order_scope a join line_order_scope other
                on other.order_key=a.order_key and other.part_no=a.part_no
                join line b on b.id=other.id where a.id=l.id and other.active and b.operation='sale'
                  and b.id<>l.id and b.process_id=l.process_id and (
                    b.process_step between 5 and 10 or
                    (b.process_step in (4,11,12) and b.quantity>coalesce((select sum(
                      case m.kind when 'reserve' then m.quantity else -m.quantity end)
                      from stock_move m where m.line_id=b.id and m.nomenclature_id=b.nomenclature_id
                      and m.kind in ('reserve','unreserve')),0)))
                  and b.status not in ('cancelled','refused','closed')
                order by b.process_step,b.id limit 1) end waiting_line,
            case when l.status='new' and l.nomenclature_id is not null then
              (select coalesce(sum(on_hand-reserved),0)::text from stock_balance
                where nomenclature_id=l.nomenclature_id) end as free,
            (select coalesce(sum(case kind when 'reserve' then quantity when 'unreserve' then -quantity else 0 end),0)::text
             from stock_move where line_id=l.id and nomenclature_id=l.nomenclature_id) held,
            (select (sum(quantity) >= l.quantity)::text from stock_move
              where line_id=l.id and nomenclature_id=l.nomenclature_id and kind='expense') expense,
            co.id as customer, so.id as supplier, rc.id as receipt, sh.id as shipment,
            case when l.signed_original then sh.id end as signed, ret.id as return, wo.id as work,
            (select i.id from invoice i where i.supplier_order_id=so.id and i.kind='incoming'
             and i.deleted_at is null and i.status='sent' and i.amount>0 and not exists (
               select 1 from invoice draft where draft.supplier_order_id=so.id and draft.kind='incoming'
               and draft.status='draft' and draft.deleted_at is null) order by i.id limit 1) as sent,
            (select i.id from invoice i where i.supplier_order_id=so.id and i.kind='incoming' and i.status='paid'
             and i.deleted_at is null and i.amount>0 and not exists (select 1 from invoice pending
               where pending.supplier_order_id=so.id and pending.kind='incoming' and pending.deleted_at is null
               and (pending.status<>'paid' or coalesce(pending.amount,0)<=0)) order by i.id limit 1) as paid
       from line l
       ${mixedSupply}
       left join nomenclature n on n.id=l.nomenclature_id and n.deleted_at is null
       left join customer_order co on co.id=l.customer_order_id and co.deleted_at is null
       left join supplier_order so on so.id=l.supplier_order_id and so.deleted_at is null
       left join receipt rc on rc.id=l.receipt_id and rc.deleted_at is null
       left join shipment sh on sh.id=l.shipment_doc_id and sh.deleted_at is null
       left join return_order ret on ret.id=l.return_id and ret.deleted_at is null
       left join work_order wo on wo.id=l.work_order_id and wo.deleted_at is null
       where l.id=any($1::uuid[])`, params);
  return rows;
}

export function documentType(bytes:Buffer) {
  const hex = bytes.subarray(0,12).toString('hex');
  return hex.startsWith('255044462d') ? 'application/pdf'
    : hex.startsWith('ffd8ff') ? 'image/jpeg'
    : hex.startsWith('89504e470d0a1a0a') ? 'image/png'
    : /^52494646.{8}57454250/.test(hex) ? 'image/webp' : null;
}
