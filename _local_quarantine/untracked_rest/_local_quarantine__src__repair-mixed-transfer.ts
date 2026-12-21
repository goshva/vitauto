import {pool} from './db.ts';
import {mixedLink,supplyError} from './mixed-receipt.ts';
import {stepFacts} from './step-evidence.ts';
import {lockNomenclatures} from './stock-moves.ts';

// Одноразовое исправление задания старого формата. ID задания обязателен.
// Полный снимок, включая автора просмотра, переносится в историю до разблокировки строки.
export async function repairMixedTransfer(task:string) {
  const db=await pool.connect();
  try {
    await db.query('begin');
    const {rows}=await db.query(`select l.id,l.nomenclature_id,b.id purchase,b.process_step,
        l.quantity,b.quantity buy,t.source_cell
      from zone_task t join line l on l.id=t.line_id join line b on ${mixedLink}
      join warehouse_zone z on z.id=t.target_zone
      where t.id=$1 and t.done_at is null and z.code='REC'
        and t.process_id='mixed_order' and t.process_step=9 and t.quantity=l.quantity
        and t.nomenclature_id=l.nomenclature_id and t.source_cell=l.cell_id
        and l.process_id=t.process_id and l.process_step=9 and l.operation='sale' and not l.deleted
        and l.status='acceptance' and l.receipt_id is null and b.receipt_id is null
        and b.process_id=l.process_id and b.supplier_id=l.supplier_id
        and ((b.process_step=8 and b.status='in_transit') or (b.process_step=9 and b.status='acceptance'))
        and b.quantity>0 and b.quantity<l.quantity
      for update of l,b,t`,[task]);
    if(rows.length!==1) throw Error('Ожидается одно незавершённое задание K1 с одной связанной закупкой.');
    const line=rows[0];
    await lockNomenclatures(db,[line.nomenclature_id]);
    const facts=await stepFacts(db,line.id);
    if(facts.parts!=='1' || facts.supplier_state!=='confirmed' ||
        (await db.query(`select 1 from stock_move where line_id=$1 and kind='receipt'`,[line.purchase])).rowCount)
      throw Error('Проверьте фактическое поступление и заказ поставщику.');
    if(line.process_step===8) {
      await db.query(`update line set process_step=9,status='acceptance',version=version+1,updated_at=now()
        where id=$1`,[line.purchase]);
      await db.query(`insert into audit_log(login,entity,entity_id,action,field,old_value,new_value,comment,details)
        values('system','line',$1,'step','process_step','8','9','Синхронизация с продажей на K1 без проведения УПД',
          jsonb_build_object('process','mixed_order','sale',$2::uuid,'taskId',$3::uuid))`,[line.purchase,line.id,task]);
    }
    const error=supplyError(await stepFacts(db,line.id));
    if(error) throw Error(error);
    await db.query(`with archived as (
      delete from zone_task where id=$1 and done_at is null returning *
    ) insert into audit_log(login,entity,entity_id,action,field,old_value,new_value,comment,details)
      select 'system','line',line_id,'update','zone_task',
        case when seen_at is null then 'Создано' else 'Просмотрено' end,'Отменено',
        'Ошибочное перемещение резерва на K1. Ожидается приёмка закупочной части по УПД.',
        jsonb_build_object('taskId',id,'cancelledTask',to_jsonb(archived),'purchase',$2::uuid)
      from archived`,[task,line.purchase]);
    await db.query('update line set version=version+1,updated_at=now() where id=$1',[line.id]);
    await db.query('commit');
    return line;
  } catch(e) {
    await db.query('rollback');
    throw e;
  } finally { db.release(); }
}
