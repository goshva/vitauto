import type { PoolClient } from 'pg';
import assert from 'node:assert/strict';
import { pool } from '../src/db.ts';

import {receiptReturnSql} from '../src/receipt-return.ts';

// При обновлении стенда WAVE-01…18 уже могут быть пройдены.
export async function verifyDirectReturnSeed(db:PoolClient){
  const {rows}=await db.query(`select l.status,l.shipment_doc_id,l.return_id,l.quantity::float qty,
      p.available::float available,p.request,p.sent::float sent,p.receipt,p.number,z.code zone,
      v."receivedQty"::float received,v."shippedQty"::float shipped,v."returnedQty"::float returned
    from customer_order o join line l on l.customer_order_id=o.id join line_view v on v.id=l.id
    join warehouse_zone z on z.id=l.zone_id cross join lateral (${receiptReturnSql}) p
    where o.number='WAVE-19' and o.deleted_at is null and not l.deleted`);
  assert.deepEqual(rows,[{status:'to_stock',shipment_doc_id:null,return_id:null,qty:4,available:4,
    request:null,sent:0,receipt:'WAVE-19-R',number:'WAVE-19-P1',zone:'BG',received:4,shipped:0,returned:0}],
    'WAVE-19 · нужны четыре свободные детали на большом складе без отгрузки и возврата');
}

// Контроль исходных условий, до ручного прохождения. Не изменяет данные.
export async function verifyWaves(db:PoolClient){
  const q=async(sql:string)=>(await db.query(sql)).rows;
  const lines=await q(`select o.number,l.*,v."reserveQty"::float held,v."receivedQty"::float received,
    v."shippedQty"::float shipped,v."returnedQty"::float returned,coalesce(a."customerPaid",0)::float paid,
    coalesce(a."supplierPaid",0)::float cost_paid, o.author_id owner, n.deleted_at removed,z.predefined,
    f.fact_name,f.vehicle_plate,s.status shipping,r.posted
    from customer_order o join line l on l.customer_order_id=o.id join line_view v on v.id=l.id
    join line_fact f on f.id=l.id left join line_allocations a on a.line_id=l.id
    left join warehouse_zone z on z.id=l.zone_id left join nomenclature n on n.id=l.nomenclature_id
    left join shipment s on s.id=l.shipment_doc_id left join receipt r on r.id=l.receipt_id
    where o.number like 'WAVE-%' and not l.deleted and o.deleted_at is null order by o.number`);
  assert.equal(lines.length,26,'Ожидалось 26 исходных строк');
  const order=(i:number)=>lines.filter(l=>l.number==='WAVE-'+String(i).padStart(2,'0'));
  for(let i=1;i<=19;i++){
    const items=order(i);
    assert.equal(items.length,[1,2,4,7,11,12,16].includes(i)?2:1,'Состав заказа '+i);
    for(const l of items){
      assert(l.owner&&l.author_id===l.owner&&l.fact_name&&l.vehicle_plate&&!l.removed);
      assert.equal(!l.nomenclature_id,i===1||i===18);
      assert(!l.cell_id||l.predefined);
    }
  }
  assert.deepEqual(order(2).map(x=>Number(x.sale_price)).sort(),[1250,2000]);
  assert.equal(order(3)[0].held,0);
  const deficit=order(4).find(x=>x.to_order);
  assert.equal(Number(deficit.quantity),3);
  assert.equal(order(4).find(x=>x.id===deficit.parent_line_id).held,2);
  assert.equal(order(5)[0].nomenclature_id,order(17)[0].nomenclature_id);
  assert.equal(order(6)[0].posted,false);
  assert.equal(order(6)[0].received,0);
  assert(order(7).every(x=>x.held===2&&x.process_step===12));
  assert.equal(order(8)[0].shipping,'new');
  assert.equal(order(8)[0].shipped,0);
  assert.equal(order(9)[0].shipped,5);
  assert.equal(order(10)[0].returned,1);
  assert.deepEqual(order(11).map(x=>x.paid).sort(),[1500,2000]);
  assert.equal(order(12).filter(x=>x.status==='cancelled').length,1);
  assert(order(13)[0].owner!==order(3)[0].owner&&order(13)[0].held===2);
  const complete=order(14)[0];
  assert.deepEqual([complete.received,complete.shipped,complete.returned,complete.paid,complete.cost_paid],[5,5,1,10000,5000]);
  assert.equal(new Set(order(16).map(x=>x.supplier_id)).size,2);
  assert.equal(order(17)[0].received,2);
  for(const i of [14,17]){
    assert.equal(order(i)[0].shipping,'closed');
    assert.equal(order(i)[0].status,'closed');
  }
  const returns=await q(`select r.number,r.status,ri.issued_at from return_order r
    join return_item ri on ri.return_id=r.id where r.number like 'WAVE-%' and r.deleted_at is null`);
  assert.equal(returns.length,3);
  assert(returns.some(r=>r.number==='WAVE-10-C'&&r.status==='accepted'));
  assert(returns.some(r=>r.number==='WAVE-14-V'&&r.status==='closed'&&r.issued_at));
  assert.equal((await q("select id from order_reminder where title like 'WAVE-07%' and done_at is null and cancelled_at is null")).length,1);
  assert(order(18)[0].urgency);
  const balance=await q(`select n.code,z.code zone,b.on_hand::float qty,b.reserved::float held
    from stock_balance b join nomenclature n on n.id=b.nomenclature_id
    join storage_cell c on c.id=b.cell_id join warehouse_zone z on z.id=c.zone_id where n.code like 'WAVE-%'`);
  assert(balance.every(b=>b.held>=0&&b.qty>=b.held));
  assert.equal(balance.find(b=>b.code==='WAVE-03'&&b.zone==='SM')?.qty,2);
  assert.equal(new Set(balance.filter(b=>b.code==='WAVE-15'&&b.qty>0).map(b=>b.zone)).size,6);
  assert.equal(balance.find(b=>b.code==='WAVE-14')?.qty,0);
  await verifyDirectReturnSeed(db);
  console.log('Проверено 19 заказов, 26 строк, 6 зон, резервы, оплата и возвраты.');
}
if(import.meta.main){
  const db=await pool.connect();
  try{await db.query('begin isolation level repeatable read read only');await verifyWaves(db);}
  finally{await db.query('rollback');db.release();await pool.end();}
}
