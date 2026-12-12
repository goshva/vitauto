import { canonById } from './canon-columns.ts';
import { guardLinePatch } from './canon-auth.ts';

const patchFields: Record<string,string> = {
  qty:'quantity',price:'cost_price',extra_field_1:'sale_price',rrc:'rrc',coefficient:'coefficient',
  qty_norm_hours_client:'norm_hours',comment:'comment',comment_2:'comment2',urgency_fact:'urgency',
  territory_fact:'territory',doc_signed_original:'signed_original',
};

export function manualLineField(columnId: string, row: Record<string,unknown>, role: string, actorId: string | null) {
  const field = patchFields[columnId];
  if (role !== 'admin' || !field) return null;
  return guardLinePatch({ role,actorId,columnId,status:String(row.status),authorId:row.authorId as string | null,
    signedOriginal:row.signedOriginal === true,lineClosed:row.status === 'closed',documentRegistered:row.documentRegistered === true,
    writable:canonById(columnId)?.writable ?? null }).allowed ? field : null;
}
