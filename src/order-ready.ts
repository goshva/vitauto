import { createHash } from 'node:crypto';
import { pool } from './db.ts';
import { finalSql } from './domain/final-line.ts';
import { checkSelected } from './batch-review.ts';
import { stepAt } from './domain/step-move.ts';
import type { MarkedLine } from './views/chain.ts';

type Item=MarkedLine & { orderKey:string; version:number; processId:string; processStep:number; activeCount:number };
export type ReadyGroup={token:string; lines:Item[]; label:string};

export async function readyOrders(keys:string[],operation:string,role:string) {
  const groups=new Map<string,ReadyGroup[]>();
  if (!keys.length) return groups;
  const {rows}=await pool.query<Item>(`select l.id,l.version,l.status,l.process_id as "processId",
    l.process_step as "processStep",o.order_key as "orderKey",
    (count(*) over(partition by o.order_key))::int as "activeCount"
    from line_order_scope o join line l on l.id=o.id where not ${finalSql()} and o.operation=$1
    and o.order_key=any($2::text[]) order by o.order_key,l.process_step,l.id`,[operation,keys]);
  await checkSelected(rows,role,true);
  const buckets=new Map<string,Item[]>();
  for (const l of rows) {
    if (l.checks?.length || l.attachmentNeeded || l.purchaseReady || l.issueId || l.draftReady) continue;
    const id=JSON.stringify([l.orderKey,l.processId,l.processStep,l.result,l.intake,l.nextStep,l.receiptShipment]);
    if (!buckets.has(id)) buckets.set(id,[]);
    buckets.get(id)!.push(l);
  }
  for(const lines of buckets.values()){
    const l=lines[0]!;
    const current=stepAt(l.processId,l.processStep)!;
    const next=stepAt(l.processId,l.nextStep??l.processStep+1)!;
    const dest=l.intake && next.nodes.includes('M1') ? stepAt(l.processId,l.processStep+2)! : next;
    const label=l.receiptShipment ? 'Подтверждаю получение клиентом по ведомости № '+l.receiptNumber :
      lines.some(row=>row.reserveNeeded) ? 'Зарезервировать товар → M3' : current.nodes.join('+')+' → '+dest.nodes.join('+')+' · '+dest.titles.join(' / ');
    const token=createHash('sha256').update(JSON.stringify(lines)).digest('hex');
    if (!groups.has(l.orderKey)) groups.set(l.orderKey,[]);
    groups.get(l.orderKey)!.push({token,lines,label});
  }
  return groups;
}
