import { incomingRequest } from './line-tasks.ts';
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
  nodes: string[], actor: string, facts: Record<string,string|null>, file?: z.infer<typeof attachmentSchema>) {
  if (nodes.includes('M9') || nodes.includes('K3'))
    return savePicking(client,lineId,process,step,actor,nodes.includes('K3'),file);
  const required = stepDocuments(nodes);
  if (!required.length) return [];
  const ids = [];
  for (const { title, link } of required) {
    const reference = link && facts[link];
    if (!reference && !file) throw new Problem(409, 'document_required',
      `Для завершения шага ${step} требуется документ «${title}». Приложите файл или свяжите документ со строкой.`);
    const bytes = file && Buffer.from(file.content, 'base64');
    if (bytes && bytes.length > MAX_FILE_BYTES) throw new Problem(413, 'file_size', 'Размер файла превышает 5 МБ.');
    const saved = await client.query<{ id: string }>(
      `insert into step_evidence(line_id,process_id,process_step,document_title,actor_id,reference,filename,contents)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [lineId,process,step,title,actor,file ? null : reference,file?.filename,bytes]);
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
            exists(select 1 from zone_task t where t.line_id=l.id and t.done_at is null)::text as pending,
            so.status supplier_state, sh.status shipment_state, ret.status return_state,
            ret.kind return_kind, wo.status work_state, rc.posted::text posted,
            l.quantity::text qty, l.nomenclature_id part, n.kind item_kind, l.supplier_id vendor,
            l.supplier_order_id order_id, so.number order_number, n.name item, n.article,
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
