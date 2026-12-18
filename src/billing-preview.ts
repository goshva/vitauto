import { createHash } from 'node:crypto';
import { pool } from './db.ts';
import { paymentStage } from './payment-stage.ts';
import { stepAt } from './domain/step-move.ts';

type StageLine = {id:string;version:number;status:string;stage:string|null;process_id:string;process_step:number};
type Bill = {id:string;number:string;status:string;amount:string|null;date:string|null};

export const stageSql=`select l.id,l.version,l.process_id,l.process_step,l.status,${paymentStage} stage
  from line l where not l.deleted and supplier_order_id=$1 order by l.id`;
export const billsSql=`select id,number,status,amount,to_char(date,'DD.MM.YYYY') as date from invoice
  where supplier_order_id=$1 and kind='incoming' and deleted_at is null order by id`;

export function billingSnapshot(lines:StageLine[],bills:Bill[]) {
  return createHash('sha256').update(JSON.stringify([lines.filter(l=>l.stage),bills])).digest('hex');
}

export async function billingPreview(order:{id:string;status:string;version:number},lineId:string,version:number) {
  const [{rows:lines},{rows:bills}]=await Promise.all([
    pool.query<StageLine>(stageSql,[order.id]),pool.query<Bill>(billsSql,[order.id]),
  ]);
  const p1=lines.filter(l=>l.stage==='P1');
  const targets=p1.length?p1:lines.filter(l=>l.stage==='M7');
  const positions=targets.length ? (await pool.query<{position:string;operation:string}>(
    'select v.order as position,v.operation from line_view v where v.id=any($1::uuid[]) order by v.order desc',
    [targets.map(l=>l.id)])).rows : [];
  const current=order.status==='confirmed' && bills.length>0 && bills.every(b=>Number(b.amount)>0) &&
    targets.some(l=>l.id===lineId && l.version===version);
  const canSend=current && p1.length>0 && lines.every(l=>!l.stage || ['ordered','paid'].includes(l.status));
  const destinations=targets.map(l=>stepAt(l.process_id,l.process_step+1)?.nodes.join(' + '));
  const canAdvance=current && !p1.length && bills.every(b=>b.status==='paid') && destinations.every(Boolean);
  return {bills,positions,snapshot:canSend?billingSnapshot(lines,bills):null,
    hasP1:p1.length>0,next:canAdvance?{snapshot:billingSnapshot(lines,bills),title:[...new Set(destinations)].join(', ')}:null};
}
