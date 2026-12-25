import {z} from 'zod';
import type {ParsedRow} from './import-template.ts';
import {parseUrgent} from './import-numbers.ts';

const text=z.string().trim();
const changes=z.strictObject({
  line:z.number().int().positive(),
  name:text.min(1).optional(),
  article:text.optional(),
  quantity:text.regex(/^\d{1,8}([.,]\d{1,2})?$/).transform(v=>v.replace(',','.')).refine(v=>Number(v)>0).optional(),
  unit:text.optional(),plate:text.optional(),base:text.optional(),
  urgencyText:text.optional(),comment:text.optional(),categoryId:z.uuid().optional()
});

// Передаём только правки, исходные позиции повторно читаем из файла.
export function applyPreview(rows:ParsedRow[],raw:unknown) {
  if (typeof raw!=='string' || Buffer.byteLength(raw)>5*1024*1024) return false;
  let input:unknown;
  try { input=JSON.parse(raw); } catch { return false; }
  const parsed=z.strictObject({defaultId:z.uuid().nullable(),edits:z.array(changes).max(rows.length)}).safeParse(input);
  if (!parsed.success) return false;
  const byLine=new Map(rows.map(row=>[row.line,row]));
  for (const {line,...patch} of parsed.data.edits) {
    const row=byLine.get(line);
    if (!row) return false;
    byLine.delete(line);
    Object.assign(row,patch);
    for (const key of ['article','unit','plate','base','urgencyText'] as const) row[key] ||= null;
    row.urgent=parseUrgent(row.urgencyText ?? '');
  }
  for (const row of rows) row.categoryId ??= parsed.data.defaultId ?? undefined;
  return rows.every(row=>row.categoryId);
}
