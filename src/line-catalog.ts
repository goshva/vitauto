import {checkLineOrderAuthor} from './domain/document-rights.ts';
import {noActiveMovements} from './line-reservation.ts';
import {actorOf} from './auth.ts';
import type { Context } from 'hono';
import { z } from 'zod';
import { record } from './audit.ts';
import { roleOf } from './auth.ts';
import { pool } from './db.ts';
import { processById } from './domain/process-map.ts';
import { uuid } from './domain/uuid.ts';
import { Problem } from './problem.ts';

const input = z.object({
  previousId: uuid.optional(), nomenclatureId: uuid, version: z.number().int().positive(), confirmed: z.literal(true),
});

export async function bindCatalogPart(c:Context) {
  if (!['manager','admin'].includes(roleOf(c)))
    throw new Problem(403,'forbidden','Подбор доступен менеджеру и администратору.');
  const id = uuid.safeParse(c.req.param('id'));
  const parsed = input.safeParse(await c.req.json().catch(()=>null));
  if (!id.success || !parsed.success)
    throw new Problem(400,'bad_request','Выберите номенклатуру и подтвердите привязку.');
  const {nomenclatureId,version} = parsed.data;
  const db = await pool.connect();
  try {
    await db.query('begin');
    const denied=await checkLineOrderAuthor(db,actorOf(c),id.data);
    if(denied) throw denied;
    const {rows:[line]} = await db.query(`select process_id,process_step,nomenclature_id from line
      where id=$1 and version=$2 and not deleted and operation='sale' and status='new'
        and nomenclature_id is not distinct from $3::uuid
        and supplier_order_id is null and supplier_offer_id is null and receipt_id is null and shipment_doc_id is null
        and ${noActiveMovements('line')}
        and not exists(select 1 from line b where b.parent_line_id=line.id and not b.deleted)
        for update`,[id.data,version,parsed.data.previousId??null]);
    if (!line?.process_id || !processById(line.process_id)?.steps.some(s=>s.n===line.process_step && s.nodes.includes('M2')))
      throw new Problem(409,'version_conflict','Строка изменилась или подбор уже выполнен. Откройте карточку заново.');
    const {rows:[part]} = await db.query("select article,name from nomenclature where id=$1 and deleted_at is null and not inactive and stock_enabled and kind='good' for share",[nomenclatureId]);
    if (!part) throw new Problem(409,'part_missing','Позиция недоступна для складского учёта. Выберите другой товар.');
    await db.query(`update line set nomenclature_id=$2,version=version+1,updated_at=now() where id=$1`,
      [id.data,nomenclatureId]);
    await record(c,{entity:'line',entityId:id.data,action:'update',field:'nomenclature_id',
      oldValue:line.nomenclature_id,newValue:nomenclatureId,details:{node:'M2',process:line.process_id,...part}},db,{strict:true});
    await db.query('commit');
    return c.json({nomenclatureId});
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally { db.release(); }
}
