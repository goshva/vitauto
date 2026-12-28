import type {Context} from 'hono';
import type {PoolClient} from 'pg';
import {record} from './audit.ts';
import {userIdOf} from './auth.ts';
import {canMove,stepAt} from './domain/step-move.ts';
import {reviewProcess} from './process-review.ts';
import {saveStepEvidence,stepFacts} from './step-evidence.ts';
import {Problem} from './problem.ts';

const routes={
  shipment_doc_id:['delivery_split','return_internal'],
  work_order_id:['car_repair_in','repair_stock'],
  return_id:['return_mgr']
};

// Строки уже закрыты и заблокированы документом. Версия увеличена при закрытии.
export async function finishDocument(c:Context,db:PoolClient,key:keyof typeof routes,id:string){
  const {rows}=await db.query(`select id,process_id,process_step from line
    where ${key}=$1 and process_id=any($2) and status='closed' and not deleted order by id for update`,[id,routes[key]]);
  for(const {id:line,process_id:process,process_step:n} of rows){
    const step=stepAt(process,n);
    const next=step && canMove(process,n);
    if(!step || !next || next.status!=='closed' || canMove(process,next.n)) continue;
    const facts=await stepFacts(db,line);
    const review=reviewProcess(process,n,'closed',facts);
    if(review.blocks.length || facts.pending==='true')
      throw new Problem(409,'close_pending',review.blocks.join(' ') || 'Завершите складское перемещение.');
    const evidence=await saveStepEvidence(db,line,process,n,step.nodes,userIdOf(c)!,facts);
    await db.query('update line set process_step=$2 where id=$1',[line,next.n]);
    await record(c,{entity:'line',entityId:line,action:'step',field:'process_step',oldValue:n,newValue:next.n,
      details:{process,automatic:true,document:id,evidence}},db,{strict:true});
  }
}
