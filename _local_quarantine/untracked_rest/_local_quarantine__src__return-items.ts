import type {PoolClient} from 'pg';
import {Problem} from './problem.ts';
import {addMove,lockNomenclatures} from './stock-moves.ts';

export async function nextReturn(db:PoolClient) {
  await db.query("select pg_advisory_xact_lock(hashtext('return-number'))");
  const {rows:[r]}=await db.query("select coalesce(max(substring(number from '^ВЗ-([0-9]+)$')::bigint),0)+1 n from return_order");
  return 'ВЗ-'+String(r.n).padStart(4,'0');
}

// Both the selector and posting validation use the same purchase links.
export const returnSources = `select so.id,so.counterparty_id,so.number,cp.name,sum(b.quantity) qty
  from line b join supplier_order so on so.id=b.supplier_order_id
  join counterparty cp on cp.id=so.counterparty_id
  where so.deleted_at is null and so.status<>'cancelled' and not b.deleted
    and (b.id=l.id or (b.parent_line_id=l.id and b.operation='purchase'))
    and b.nomenclature_id=l.nomenclature_id
  group by so.id,so.counterparty_id,so.number,cp.name order by cp.name,so.number`;

// Проверяем весь документ, включая несколько строк одной партии в одной ячейке.
// Вызовы используют только внутренние SQL-выражения, id документа передаётся параметром.
export function confirmedReturnStock(source:'ro.id'|'$1') {
  return `exists (select 1 from return_item where return_id=${source})
    and not exists (
      select 1 from return_item it join line x on x.id=it.line_id
      left join stock_balance b on b.nomenclature_id=x.nomenclature_id
        and b.warehouse_id is not distinct from x.warehouse_id
        and b.cell_id is not distinct from x.cell_id and b.batch_id is not distinct from x.batch_id
      where it.return_id=${source}
      group by x.nomenclature_id,x.warehouse_id,x.cell_id,x.batch_id,b.on_hand,b.reserved
      having coalesce(b.on_hand-b.reserved,0)<sum(it.quantity)
        or bool_or(x.deleted or x.return_id is distinct from it.return_id
          or exists(select 1 from zone_task t where t.line_id=x.id and t.done_at is null)
          or (select coalesce(sum(case when m.kind='return' then m.quantity else -m.quantity end),0)
              from stock_move m where m.line_id=x.id and m.kind in ('return','write_off')
                and m.nomenclature_id=x.nomenclature_id)<it.quantity)
    )`;
}

export async function supplierRequest(db:PoolClient,source:string,actor:string|null,issueNow=false,orderId?:string) {
  const {rows:[original]}=await db.query(`select * from return_order where id=$1 and deleted_at is null
    and kind<>'supplier' and status=$2 for update`,[source,issueNow?'to_supplier':'accepted']);
  if(!original) throw new Problem(409,'not_received','Сначала примите возврат клиента.');
  const {rows:[existing]}=await db.query('select id,number from return_order where source_return_id=$1 and deleted_at is null',[source]);
  if(existing){
    if(issueNow)return existing;
    throw new Problem(409,'requested','Заявка поставщику уже создана.');
  }
  const {rows}=await db.query(`select ri.*,l.nomenclature_id from return_item ri
    join line l on l.id=ri.line_id and l.return_id=ri.return_id and not l.deleted
    where ri.return_id=$1 order by l.id for update of l`,[source]);
  if(!rows.length)throw new Problem(409,'no_items','В документе нет подтверждённых позиций.');
  await lockNomenclatures(db,rows.map(r=>r.nomenclature_id).filter(Boolean));
  const {rows:[stock]}=await db.query(`select ${confirmedReturnStock('$1')} as ready`,[source]);
  if(!stock.ready)throw new Problem(409,'shortage','Склад не подтвердил свободный остаток всей партии. Проверьте приёмку, резерв и перемещение.');
  for(const item of rows){
    const {rows:links}=await db.query(`select p.* from line l cross join lateral (${returnSources}) p
      where l.id=$1 and ($2::uuid is null or p.id=$2)`,[item.line_id,orderId??null]);
    if(links.length!==1)throw new Problem(409,'supplier_unknown','Не определена единственная исходная закупка. Проверьте поставщика.');
    const {rows:[limit]}=await db.query(`select coalesce(sum(ri.quantity),0)+$3::numeric <= $4::numeric ok
      from return_item ri join return_order r on r.id=ri.return_id
      where ri.line_id=$1 and ri.supplier_order_id=$2 and r.deleted_at is null and r.kind='supplier'`,
      [item.line_id,links[0].id,item.quantity,links[0].qty]);
    if(!limit.ok) throw new Problem(409,'supplier_limit','Количество превышает остаток закупки у поставщика.');
    item.supplier_id=links[0].counterparty_id;
    item.supplier_order_id=links[0].id;
  }
  if(new Set(rows.map(x=>x.supplier_id)).size!==1)throw new Problem(409,'mixed_supplier','Оформите возвраты разных поставщиков отдельно.');
  const number=await nextReturn(db);
  const {rows:[head]}=await db.query(`insert into return_order(number,kind,status,operation,counterparty_id,
    warehouse_id,author_id,shipment_id,source_return_id) values($1,'supplier','accepted','purchase',$2,$3,$4,$5,$6) returning id,number`,
    [number,rows[0].supplier_id,original.warehouse_id,actor,original.shipment_id,source]);
  for(const item of rows) await db.query(`insert into return_item(return_id,line_id,quantity,prior_status,supplier_id,supplier_order_id)
    values($1,$2,$3,'to_stock',$4,$5)`,[head.id,item.line_id,item.quantity,item.supplier_id,item.supplier_order_id]);
  return {...head,lines:rows.length};
}

// Выдача использует фактическое место хранения возвращённой позиции.
// Расход поставщику не попадает в количество, отгруженное клиенту.
export async function issueReturn(db:PoolClient,id:string,actor:string|null){
  const {rows:[doc]}=await db.query('select source_return_id,kind from return_order where id=$1',[id]);
  const source=doc.source_return_id??id;
  if(doc.kind==='supplier' && !doc.source_return_id)throw new Problem(409,'no_source','Нужна привязка к приёмке возврата.');
  const target=doc.source_return_id?id:(await supplierRequest(db,source,actor,true)).id;
  const peer=target===id?source:target;
  const changed=await db.query(`update return_order set status='to_supplier',version=version+1,updated_at=now()
    where id=$1 and status='accepted' and deleted_at is null`,[peer]);
  if(!changed.rowCount)throw new Problem(409,'already_issued','Возврат уже обработан.');
  const {rows}=await db.query(`select l.id,l.nomenclature_id,l.warehouse_id,l.cell_id,l.batch_id,ri.quantity,
    l.return_id,so.counterparty_id,ri.supplier_id,ri.issued_at,l.deleted
    from return_item ri join line l on l.id=ri.line_id
    left join supplier_order so on so.id=ri.supplier_order_id and so.deleted_at is null and so.status<>'cancelled'
    where ri.return_id=$1 order by l.id for update of l,ri`,[target]);
  if(!rows.length)throw new Problem(409,'no_items','Нет строк для выдачи.');
  await lockNomenclatures(db,rows.map(r=>r.nomenclature_id));
  for(const r of rows){
    if(r.deleted || r.issued_at || r.return_id!==source || !r.supplier_id || r.counterparty_id!==r.supplier_id)
      throw new Problem(409,'invalid_return','Изменилась привязка возврата к закупке.');
    const ok=await db.query(`select 1 from stock_balance where nomenclature_id=$1 and warehouse_id is not distinct from $2
      and cell_id is not distinct from $3 and batch_id is not distinct from $4 and on_hand-reserved >= $5
      and not exists(select 1 from zone_task where line_id=$6 and done_at is null)`,
      [r.nomenclature_id,r.warehouse_id,r.cell_id,r.batch_id,r.quantity,r.id]);
    if(!ok.rowCount)throw new Problem(409,'shortage','Проверьте свободный остаток и завершите перемещение.');
    await addMove(db,{kind:'write_off',nomenclatureId:r.nomenclature_id,warehouseId:r.warehouse_id,
      cellId:r.cell_id,batchId:r.batch_id,lineId:r.id,quantity:r.quantity,authorId:actor,comment:'Возврат поставщику '+target});
  }
  await db.query('update return_item set issued_at=now(),issued_by=$2 where return_id=$1',[target,actor]);
  return source;
}
