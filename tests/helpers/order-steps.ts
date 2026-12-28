// Только из scripts/verify-order-steps.ts. Каждая точка маршрута имеет отдельный заказ.
import assert from 'node:assert/strict';
import {pool} from '../../src/db.ts';
import {PROCESSES} from '../../src/domain/process-map.ts';
import {request,USERS} from './request.ts';
import {selectInOrder} from '../../src/order-scope.ts';
import {checkSelected} from '../../src/batch-review.ts';
import {clearSelection,selectedLinesOf} from '../../src/selection.ts';
import {prepareChain} from './chain-documents.ts';
import {Problem} from '../../src/problem.ts';
import {finalSql} from '../../src/domain/final-line.ts';

const [, ,mode,size,file]=process.argv;
const count=Number(size);
const q=async(sql:string,args:unknown[]=[])=>(await pool.query(sql,args)).rows;
const actor=USERS.admin!;
const results:object[]=[];
const read=(ids:string[])=>q(`select id,process_step,version,status,customer_order_id,
  (select count(*)::int from audit_log where entity='line' and entity_id=l.id and action='step') logs
  from line l where id=any($1) and not deleted order by id`,[ids]);

async function fixture(number:string){
  const [base]=await q(`select l.id,l.customer_order_id from line l join customer_order o on o.id=l.customer_order_id
    where o.number=$1 and l.operation='sale' and l.norm_hours is null and not l.deleted`,[number]);
  assert(base,number);
  // Контрольный набор содержит также вспомогательные строки работ и закупок.
  await q("update line set deleted=true where customer_order_id=$1 and operation='sale' and id<>$2",[base.customer_order_id,base.id]);
  // В контрольных снимках дочерняя закупка остаётся на K1 при дальнейшем движении продажи.
  await q(`update line b set process_step=l.process_step,status=l.status from line l
    where l.id=$1 and l.process_id='mixed_order' and l.process_step between 8 and 11
      and b.operation='purchase' and b.parent_line_id=l.id`,[base.id]);
  await q("update stock_move set author_id=$2 where line_id=$1 and kind='reserve' and author_id is null",[base.id,USERS.manager]);
  // Складская часть уже в ASM, поступившая часть пока на приёмке.
  await q(`update stock_move m set cell_id=(select c.id from storage_cell c join warehouse_zone z on z.id=c.zone_id
    where c.warehouse_id=l.warehouse_id and z.code='ASM' and not c.blocked and not c.inactive and not z.inactive
      and c.deleted_at is null and z.deleted_at is null order by c.code,c.id limit 1)
    from line l where m.line_id=l.id and l.id=$1 and l.process_id='mixed_order' and l.process_step=9`,[base.id]);
  await q("update customer_order set author_id=$2 where id=$1 and number like 'ПОЛН-virtual_buy-%'",[base.customer_order_id,USERS.manager]);
  const ids:string[]=[base.id];
  for(let i=1;i<count;i++){
    const id=crypto.randomUUID();
    for(const table of ['line','line_fact','line_mark','stock_move','step_evidence']){
      const key=['stock_move','step_evidence'].includes(table)?'line_id':'id';
      await q(`insert into ${table} select (jsonb_populate_record(null::public.${table},
        to_jsonb(t)||jsonb_build_object('id',${key==='id'?'$2::uuid':"gen_random_uuid(),'line_id',$2::uuid"}))).*
        from ${table} t where t.${key}=$1`,[base.id,id]);
    }
    await q(`insert into line select (jsonb_populate_record(null::public.line,to_jsonb(b)||
      jsonb_build_object('id',gen_random_uuid(),'parent_line_id',$2::uuid))).*
      from line b where b.parent_line_id=$1 and b.operation='purchase'`,[base.id,id]);
    await q(`insert into stock_move select (jsonb_populate_record(null::public.stock_move,
      to_jsonb(m)||jsonb_build_object('id',gen_random_uuid(),'line_id',copy.id))).*
      from line b join stock_move m on m.line_id=b.id
      join line copy on copy.parent_line_id=$2 and copy.operation='purchase'
      where b.parent_line_id=$1 and b.operation='purchase'`,[base.id,id]);
    ids.push(id);
  }
  const [scope]=await q(`select order_key from line_order_scope where id=any($1)
    group by order_key having count(*)=$2`,[ids,count]);
  assert(scope,number);
  return ids;
}

async function attempt(ids:string[],process:string,step:number,last:boolean){
  const before=await read(ids);
  assert.equal(before.length,ids.length);
  assert(before.every(l=>l.process_step===step));
  const body:Record<string,unknown>={dir:'next',confirmed:true};
  if(mode==='card'){
    const r=await request('/ui/lines/'+ids[0]+'/card');
    assert.equal(r.status,200);
    const card=await r.json() as any;
    assert.equal(card.step,step);
    assert.equal(card.process,process);
    assert.equal(card.version,before[0].version);
    body.line={id:ids[0],version:card.version,process,step};
    if(card.customerReceipt) body.customerReceipt={received:true,method:'Лично'};
    if(card.route?.reserve) body.reserve=true;
    if(card.route?.docs?.some((d:{linked:boolean})=>!d.linked) && !card.intake && !card.customerReceipt)
      body.attachment={filename:'test.txt',content:'dGVzdA=='};
  }else{
    await clearSelection(actor);
    try{await selectInOrder(actor,ids,'all')}
    catch(e){
      if(!(e instanceof Problem)) throw e;
      assert.deepEqual(await read(ids),before);
      return {result:last&&e.code==='line_finished'?'terminal':'selection',code:e.code,message:e.message};
    }
    const selected=await selectedLinesOf(actor);
    await checkSelected(selected,'admin');
    const receiptShipment=selected[0]?.receiptShipment;
    body.selection={ids,process,step,versions:ids.map(id=>before.find(row=>row.id===id).version),receiptShipment};
    if(receiptShipment) body.customerReceipt={received:true};
    if(selected.some(l=>l.reserveNeeded)) body.reserve=true;
    if(selected.some(l=>l.attachmentNeeded))
      body.attachment={filename:'test.txt',content:'dGVzdA=='};
  }
  const post=(path:string,payload:object,role='admin')=>request(path,{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify(payload)},role);
  const virtual=mode==='card' && process==='virtual_buy' && step===4;
  if(mode==='group' && process==='virtual_buy' && step===4){
    const manager=USERS.manager!;
    await clearSelection(manager);
    await selectInOrder(manager,ids,'all');
    const sent=await post('/lines/step',{...body,virtualDecision:'submit'},'manager');
    assert.equal(sent.status,200,await sent.text());
    const waiting=await read(ids);
    for(const [i,l] of waiting.entries()){
      assert.equal(l.process_step,step);
      assert.equal(l.version,before[i].version+1);
    }
    body.virtualDecision='approve';
    body.selection={ids,process,step,versions:ids.map(id=>waiting.find(l=>l.id===id).version)};
  }
  if(virtual){
    const path='/ui/lines/'+ids[0]+'/virtual-buy';
    const sent=await post(path,{version:before[0].version,confirmed:true,decision:'submit'},'manager');
    assert.equal(sent.status,200,await sent.text());
  }
  const response=virtual ? await post('/ui/lines/'+ids[0]+'/virtual-buy',{
    version:before[0].version+1,confirmed:true,decision:'approve'}) : await post('/lines/step',body);
  const data=await response.json() as any;
  const after=await read(ids);
  if(!response.ok){
    assert.deepEqual(after,before,'При отказе изменились строки или журнал');
    return {result:last&&response.status===409&&data.code==='at_boundary'?'terminal':
      response.status===409&&!last?'blocked':'error',http:response.status,code:data.code,message:data.message};
  }
  assert(!last,'Пройден последний шаг');
  if(!virtual) assert.equal(data.processed,ids.length);
  assert.equal(after.length,before.length);
  const handoff=step===1 && PROCESSES.find(p=>p.id===process)!.steps[1]?.nodes.includes('M1');
  assert.equal(data.step,handoff?3:process==='mixed_order' && step===4?12:step+1);
  for(const [i,row] of after.entries()){
    const source=before[i];
    assert.equal(row.customer_order_id,source.customer_order_id);
    assert.equal(row.process_step,data.step);
    assert.equal(row.status,data.status);
    assert(row.version>source.version,'Нет новой версии');
    assert.equal(row.logs-source.logs,handoff?2:1,'Журнал переходов');
  }
  return {result:'moved',to:data.step,status:data.status};
}

async function issue(ids:string[],step:number){
  const before=await read(ids);
  const card=await request('/ui/lines/'+ids[0]+'/card',{},'storekeeper');
  const {dispatch}=await card.json() as any;
  assert.equal(dispatch.document.affected,ids.length);
  const response=await request('/shipments/'+dispatch.document.id+'/ship',{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify({confirmed:true})},'storekeeper');
  const after=await read(ids);
  if(!response.ok){
    assert.deepEqual(after,before);
    const data=await response.json() as any;
    return {result:'blocked',http:response.status,code:data.code,message:data.message};
  }
  assert.equal(after.length,ids.length);
  for(const [i,l] of after.entries()){
    assert.equal(l.process_step,step+1);
    assert.equal(l.status,'shipped');
    assert(l.logs>before[i].logs && l.version>before[i].version);
  }
  const moves=await q("select distinct line_id from stock_move where line_id=any($1) and kind='expense'",[ids]);
  assert.equal(moves.length,ids.length);
  return {result:'moved',to:step+1,status:'shipped',via:'shipment'};
}

const snapshot=(ids:string[])=>q(`select l.process_step,l.status,${finalSql()} as finished,
  s.status as shipment,w.status as work,r.kind as return_kind,r.status as return_status,
  r.source_return_id is not null as has_source,so.status as purchase,
  exists(select 1 from return_item i where i.return_id=r.id and i.line_id=l.id) as has_item
  from line l left join shipment s on s.id=l.shipment_doc_id
  left join work_order w on w.id=l.work_order_id left join return_order r on r.id=l.return_id
  left join supplier_order so on so.id=l.supplier_order_id where l.id=any($1) order by l.id`,[ids]);

async function run(){
  const [db]=await q('select current_database() name');
  assert(db.name===process.env.STEP_DB && db.name.startsWith('vitauto_proto_round25c_mig_neg_'));
  assert(file && (mode==='card'||mode==='group') && [1,3].includes(count));
  if(process.argv.includes('--chains')){
    for(const p of PROCESSES){
      const history=[];
      const trace=[];
      let n=1;
      try{
        const ids=await fixture('ПОЛН-'+p.id+'-01');
        while(n<p.steps.length){
          const s=p.steps[n-1]!;
          const prior=await read(ids);
          const entry={step:n,nodes:s.nodes,before:await snapshot(ids),after:[] as unknown[],phase:'documents'};
          trace.push(entry);
          try{await prepareChain(ids,s.nodes[0]!)}
          finally{entry.after=await snapshot(ids)}
          if(entry.after.some((l:any)=>l.process_step!==n)){
            assert.equal(n+1,p.steps.length);
            const closed=await read(ids);
            assert.equal(closed.length,count);
            for(const [i,l] of closed.entries()){
              assert.equal(l.process_step,n+1);
              assert.equal(l.status,'closed');
              assert(l.version>prior[i].version && l.logs===prior[i].logs+1);
            }
            history.push({step:n,attempts:[{result:'moved',to:n+1,status:'closed',via:'close'}]});
            n++;
            continue;
          }
          entry.phase='transition';
          const attempts:{to?:number}[]=[];
          if(s.nodes.includes('K5')) attempts.push(await issue(ids,n));
          else for(const batch of mode==='card'?ids.map(id=>[id]):[ids])
            attempts.push(await attempt(batch,p.id,n,false));
          history.push({step:n,attempts});
          const target:number|undefined=attempts[0]?.to;
          if(!target || !attempts.every(a=>a.to===target)) break;
          assert(target>n);
          n=target;
        }
        const rows=await read(ids);
        assert.equal(rows.length,count);
        assert(rows.every(l=>l.process_step===n && l.customer_order_id===rows[0].customer_order_id));
        results.push({process:p.id,step:n,result:n===p.steps.length?'finished':'blocked',history,trace});
      }catch(e){results.push({process:p.id,step:n,result:'error',history,trace,message:String(e).slice(0,300)})}
    }
    await Bun.write(file,JSON.stringify(results,null,2));
    return;
  }
  for(const p of PROCESSES) for(const s of p.steps){
    const number='ПОЛН-'+p.id+'-'+String(s.n).padStart(2,'0');
    const attempts=[];
    try{
      const ids=await fixture(number);
      if(s.nodes.includes('K5')) attempts.push(await issue(ids,s.n));
      else for(const set of mode==='card'?ids.map(id=>[id]):[ids]){
        try {attempts.push(await attempt(set,p.id,s.n,s.n===p.steps.length))}
        catch(e){attempts.push({result:'error',message:String(e).slice(0,350)})}
      }
    }catch(e){attempts.push({result:'error',message:String(e).slice(0,350)})}
    const outcomes=new Set(attempts.map(a=>a.result));
    results.push({process:p.id,step:s.n,nodes:s.nodes.join('+'),result:outcomes.size===1?attempts[0]!.result:'partial',attempts});
  }
  await Bun.write(file,JSON.stringify(results,null,2));
}
await run().catch(e=>{console.error(e);process.exitCode=2}).finally(()=>pool.end());

