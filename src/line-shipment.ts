import { createShipmentDraft, checkDispatch, dispatchStep, nextShipmentNumber } from './shipment-dispatch.ts';
import { assertNoTransfer } from './zone-tasks.ts';
import type { Context } from 'hono';
import { z } from 'zod';
import { uuid } from './domain/uuid.ts';
import { pool } from './db.ts';
import { roleOf, userIdOf } from './auth.ts';
import { record } from './audit.ts';
import { Problem } from './problem.ts';

// Привязка только к черновикам того же заказа и клиента, без движения товара.
const eligible = `s.deleted_at is null and s.status='new' and s.operation in ('sale','shipment')
  and s.customer_order_id=l.customer_order_id and s.counterparty_id is not distinct from l.customer_id
  and (l.warehouse_id is null or s.warehouse_id is null or s.warehouse_id=l.warehouse_id)
  and nullif(trim(s.number),'') is not null`;

export async function shipmentChoices(id: string) {
  const {rows} = await pool.query(`
    select s.id,s.status,s.number,to_char(s.date,'YYYY-MM-DD') as date,s.version,
      (s.id=l.shipment_doc_id) as linked,
      (select count(*)::int from line x where x.shipment_doc_id=s.id and not x.deleted) as affected
    from line l join shipment s on (l.shipment_doc_id is null and ${eligible})
      or (s.id=l.shipment_doc_id and s.deleted_at is null)
    where l.id=$1 order by s.date desc,s.number,s.id`,[id]);
  return { linked:rows.find(r=>r.linked) ?? null, options:rows.filter(r=>!r.linked) };
}

const input = z.object({
  confirmed:z.literal(true),
  number:z.string().trim().max(100).refine(n=>!/[\r\n\0]/.test(n)),
  date:z.iso.date(),
  shipmentId:uuid.optional(),
  shipmentVersion:z.number().int().optional(),
});
const conflict = () => new Problem(409,'version_conflict','Данные изменились или отгрузка не подходит. Откройте строку заново.');

export async function saveLineShipment(c: Context) {
  const manager=roleOf(c)==='manager';
  if ((!manager && roleOf(c)!=='admin') || !userIdOf(c)) throw new Problem(403,'forbidden','Нет права оформить ведомость.');
  const id = uuid.safeParse(c.req.param('id'));
  const parsed = input.safeParse(await c.req.json().catch(()=>null));
  if (!id.success || !parsed.success)
    throw new Problem(400,'bad_request','Укажите номер, корректную дату и подтвердите сохранение отгрузки.');
  const {date,shipmentId,shipmentVersion} = parsed.data;
  if (!parsed.data.number && (!manager || shipmentId)) throw new Problem(400,'bad_number','Укажите номер отгрузки.');
  const db = await pool.connect();
  try {
    await db.query('begin');
    await db.query("select pg_advisory_xact_lock(hashtext('shipment-number'))");
    const {rows:[line]} = await db.query(`select id,operation,status,version,shipment_doc_id,process_id,process_step from line
      where id=$1 and not deleted for update`,[id.data]);
    if (!line) throw new Problem(404,'not_found','Строка не найдена.');
    const stage=dispatchStep(line.process_id,line.process_step);
    if (manager && stage!=='M12') throw new Problem(403,'step_role','Менеджер оформляет ведомость только на M12.');
    if (stage==='K5') throw new Problem(409,'already_sent','Ведомость уже передана кладовщику.');
    if (stage==='M12') await checkDispatch(db,[line.id],'M12');
    else await assertNoTransfer(db,[line.id]);
    const number = parsed.data.number || await nextShipmentNumber(db);
    if (line.operation!=='sale') throw new Problem(409,'not_sale','Отгрузка оформляется по строке продажи.');
    if (String(line.version)!==c.req.header('if-match')) throw conflict();
    if (line.shipment_doc_id && shipmentId!==line.shipment_doc_id) throw conflict();

    let target = shipmentId;
    if (!shipmentId || line.shipment_doc_id) {
      const duplicate = await db.query('select 1 from shipment where deleted_at is null and lower(trim(number))=lower($1)',[number]);
      if (duplicate.rowCount) throw new Problem(409,'duplicate_number','Такой номер уже есть. Выберите черновик из списка или укажите другой номер.');
    }
    if (!shipmentId) {
      target=await createShipmentDraft(db,line.id,number,date,userIdOf(c));
    } else if (line.shipment_doc_id) {
      // Для уже связанного документа можно только заполнить отсутствующий номер.
      const edited=await db.query(`update shipment set number=$2,version=version+1,updated_at=now()
        where id=$1 and deleted_at is null and version=$3 and nullif(trim(number),'') is null
          and date::date=$4::date`,[shipmentId,number,shipmentVersion,date]);
      if (!edited.rowCount) throw conflict();
    } else {
      const selected=await db.query(`select s.id from shipment s,line l where l.id=$1 and s.id=$2
        and s.version=$3 and s.number=$4 and s.date::date=$5::date and ${eligible} for update of s`,
        [line.id,shipmentId,shipmentVersion,number,date]);
      if (!selected.rowCount) throw conflict();
      const members=await db.query('select id,process_id,process_step from line where shipment_doc_id=$1 and not deleted order by id for update',[shipmentId]);
      if (members.rows.some(l=>dispatchStep(l.process_id,l.process_step)!==stage)) throw conflict();
      if (stage==='M12') await checkDispatch(db,[line.id,...members.rows.map(l=>l.id)],stage);
      await db.query('update shipment set version=version+1,updated_at=now() where id=$1',[shipmentId]);
    }
    await db.query('update line set shipment_doc_id=$2,version=version+1,updated_at=now() where id=$1',[line.id,target]);
    const details={confirmed:true,number,date,lineId:line.id,shipmentId:target,status:line.status,versionBefore:line.version};
    await record(c,{entity:'shipment',entityId:target!,action:shipmentId?'update':'create',
      field:shipmentId && !line.shipment_doc_id?'line_id':'number',newValue:shipmentId && !line.shipment_doc_id?line.id:number,
      details},db,{strict:true});
    await record(c,{entity:'line',entityId:line.id,action:'update',
      field:line.shipment_doc_id?'shipment_number':'shipment_doc_id',oldValue:null,
      newValue:line.shipment_doc_id?number:target,details},db,{strict:true});
    await db.query('commit');
    return c.json({id:target,number,date,version:line.version+1});
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally {db.release();}
}
