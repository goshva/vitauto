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
  nodes: string[], actor: string, file?: z.infer<typeof attachmentSchema>) {
  const required = stepDocuments(nodes);
  if (!required.length) return [];
  const { rows } = await client.query<Record<string, string | null>>(
    `select co.id as customer, so.id as supplier, rc.id as receipt, sh.id as shipment,
            case when l.signed_original then sh.id end as signed, ret.id as return, wo.id as work,
            (select i.id from invoice i where i.supplier_order_id=so.id and i.status='paid'
             and i.deleted_at is null order by i.id limit 1) as paid
       from line l
       left join customer_order co on co.id=l.customer_order_id and co.deleted_at is null
       left join supplier_order so on so.id=l.supplier_order_id and so.deleted_at is null
       left join receipt rc on rc.id=l.receipt_id and rc.deleted_at is null
       left join shipment sh on sh.id=l.shipment_doc_id and sh.deleted_at is null
       left join return_order ret on ret.id=l.return_id and ret.deleted_at is null
       left join work_order wo on wo.id=l.work_order_id and wo.deleted_at is null
       where l.id=$1`, [lineId]);
  const ids = [];
  for (const { title, link } of required) {
    const reference = link && rows[0]?.[link];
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
