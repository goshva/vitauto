import assert from 'node:assert/strict';
import {pool,DATABASE_URL} from '../src/db.ts';
import {request} from '../tests/helpers/request.ts';
import {PROCESSES} from '../src/domain/process-map.ts';
import {managerRecords} from '../src/domain/step-move.ts';

// Запускается только в одноразовой базе из verify-check-seed.ts.
const database=new URL(DATABASE_URL).pathname.slice(1);
assert.match(database,/^test_grid_[a-f0-9]{32}$/);
assert.equal((await pool.query('select current_database() db')).rows[0].db,database);
const date='2026-12-17';
const keeper='storekeeper';
const attachment={filename:'demo.pdf',content:Buffer.from('%PDF-1.4\n% demo').toString('base64')};
async function call(url:string,role:string,body?:object,version?:number,method='POST') {
  const res=await request(url,body ? {method,headers:{'content-type':'application/json',
    ...(version?{'if-match':String(version)}:{})},body:JSON.stringify({confirmed:true,...body})}:{},role);
  const data=await res.json() as any;
  assert.ok(res.ok,url+' '+role+' '+JSON.stringify(data).slice(0,320));
  return data;
}
const card=(id:string,role:string)=>call('/ui/lines/'+id+'/card',role);
const move=(c:any,role:string,more:object={})=>call('/lines/step',role,{dir:'next',
  line:{id:c.id,version:c.version,step:c.step,process:c.process},...more});
async function billing(id:string,action:string,fields:Record<string,string>={}) {
  const {rows:[s]}=await pool.query('select version from supplier_order where id=$1',[id]);
  const r=await request('/ui/supplier-orders/'+id+'/billing',{method:'POST',headers:{'if-match':String(s.version)},
    body:new URLSearchParams({action,confirmed:'true',...fields})},'manager');
  assert.ok(r.ok,action+' '+(await r.text()).slice(0,220));
}
async function transition(id:string,role:string,node:string) {
  const c=await card(id,role);
  const root='/ui/lines/'+id;
  if (node==='P1') return billing(c.supplierOrder.id,'send');
  if (node==='M7') return billing(c.supplierOrder.id,'next');
  if (node==='M13') {
    await call(root+'/virtual-buy',role,{version:c.version,decision:'submit'});
    return call(root+'/virtual-buy','admin',{version:(await card(id,'admin')).version,decision:'approve',attachment});
  }
  if (node==='K5') {
    assert.ok(c.dispatch.issue);
    return call('/shipments/'+c.dispatch.document.id+'/ship',keeper,{});
  }
  if (c.customerReceipt) return move(c,role,{customerReceipt:{received:true,method:'Телефон'}});
  assert.ok(c.intake || c.route?.next || c.dispatch?.prepare,'Нет действия в карточке');
  return move(c,role,{reserve:c.route?.reserve||undefined,
    attachment:c.route?.docs.some((d:any)=>!d.linked)?attachment:undefined});
}
async function snapshots() {
  const errors:string[]=[];
  const tasks=new Map<string,string>();
  for (const role of ['manager',keeper,'mechanic','admin']) {
    const r=await request('/lines?tasks=mine',{headers:{accept:'text/html'}},role);
    assert.equal(r.status,200);
    tasks.set(role,await r.text());
  }
  let passed=0,final=0;
  for (const p of PROCESSES) for (const step of p.steps) {
    const key=p.id+'/'+step.n;
    const node=step.nodes[0]!;
    const role=managerRecords(step.nodes)||node==='P1'?'manager':step.roles[0]==='chief_mechanic'?'mechanic':step.roles[0]!;
    try {
      const {rows:[l]}=await pool.query("select id,process_step from line where id=md5('vitauto-full-grid-v1/'||$1||'/line')::uuid",[key]);
      assert.equal(l.process_step,step.n);
      if (step.n===p.steps.length) {
        assert.equal((await card(l.id,role)).step,step.n);
        final++;
        continue;
      }
      const visible=tasks.get(role)?.includes('data-row-id="'+l.id+'"');
      await transition(l.id,role,node);
      const {rows:[after]}=await pool.query('select process_step from line where id=$1',[l.id]);
      assert.equal(after.process_step,step.n+(node==='N1' && p.steps[1]?.nodes.includes('M1')?2:1));
      assert.ok(visible,'Нет в списке задач');
      passed++;
    } catch (error) { errors.push(key+' '+node+' '+role+' '+(error as Error).message.slice(0,230)); }
  }
  console.log({passed,final},errors.join('\n'));
  assert.equal(errors.length,0);
}

async function happyCsv() {
  const {rows}=await pool.query(`select l.id,o.order_key from line l
    join line_order_scope o using(id) join line_fact f using(id)
    join nomenclature n on n.article=f.fact_article and n.deleted_at is null
    where l.internal_order_number='HAPPY-1' and l.operation='sale' and l.nomenclature_id=n.id`);
  assert.equal(rows.length,5);
  const ids=rows.map(l=>l.id);
  const manager='manager';
  const form=async(path:string,params:Record<string,string>)=>{
    const res=await request('/ui/lines/'+path,{method:'POST',body:new URLSearchParams({
      view:'sales',tasks:'all',orderKey:rows[0].order_key,confirmed:'true',...params})},manager);
    const html=await res.text();
    assert.ok(res.ok,path+' '+html.slice(0,250));
    return html;
  };
  for(const {id} of rows) {
    const m=()=>card(id,manager);
    assert.ok((await m()).intake);
    await move(await m(),manager);
    assert.ok((await m()).catalog.linked);
    await move(await m(),manager);
  }
  const selected=await form('select-page',{ids:ids.join(','),selected:'true'});
  assert.ok(selected.includes('Готовы к закупке · 5 из 5'));
  const buy=selected.match(/data-testid="prepare-purchase"[^>]*hx-vals="([^"]+)"/);
  assert.ok(buy,'Нет массовой закупки на M4');
  const purchase={...JSON.parse(buy[1]!.replaceAll('&quot;','"')),purchaseSupplier:'66666666-6666-6666-6666-666666666604'};
  const attempt=async(role:string,extra:Record<string,string>={})=>(await request('/ui/lines/prepare-purchase',
    {method:'POST',body:new URLSearchParams({view:'sales',tasks:'all',orderKey:rows[0].order_key,...purchase,...extra})},role)).status;
  assert.equal(await attempt(keeper),403);
  const stale=JSON.parse(purchase.items);
  stale[0].version++;
  assert.equal(await attempt(manager,{items:JSON.stringify(stale)}),409);
  assert.equal(await attempt(manager,{article:'SPK-IR-001'}),409);
  const created=await form('prepare-purchase',purchase);
  assert.equal(await attempt(manager),409);
  const order=(await card(ids[0],manager)).supplierOrder.id;
  assert.ok(created.includes('/documents/supplier-orders/'+order));
  const linked=await pool.query('select id from line where supplier_order_id=$1 and process_step=4',[order]);
  assert.deepEqual(linked.rows.map(l=>l.id).sort(),[...ids].sort());
  await form('step',{process:'happy',step:'4',ids:ids.join(','),orderScope:purchase.orderScope});
  await call('/supplier-orders/'+order+'/confirm',manager,{});
  await billing(order,'add',{date,due:date,number:'CSV-1',amount:'500'});
  await billing(order,'send');
  const {rows:[bill]}=await pool.query('select id from invoice where supplier_order_id=$1',[order]);
  await billing(order,'pay',{invoice:bill.id});
  await billing(order,'next');
  for(const [index,{id}] of rows.entries()) {
    const root='/ui/lines/'+id;
    await transition(id,manager,'P2');
    const incoming=await card(id,keeper);
    assert.ok(incoming.receiving?.canAct);
    const print=await request('/documents/supplier-orders/'+incoming.receiving.supplier_order_id+'/print',{},keeper);
    assert.equal(print.status,200);
    assert.ok(!(await print.text()).includes('Цена, ₽'));
    await call(root+'/receive',keeper,{number:'УПД-CSV-'+index,date,
      quantity:String(incoming.item.quantity),version:incoming.version});
    for (const n of [9,10,11,12,13,14]) {
      const c=await card(id,keeper);
      assert.equal(c.step,n);
      if (c.transfer && !c.transfer.done_at)
        for (const action of ['seen','done']) await call(root+'/transfer',keeper,
          {action,taskId:c.transfer.id,version:c.version});
      if(n!==14) await transition(id,[9,12].includes(n)?keeper:manager,c.nodes[0]);
    }
  }
  const page=await form('select-page',{ids:ids.join(','),selected:'true'});
  const vals=page.match(/data-testid="prepare-shipment"[^>]*hx-vals="([^"]+)"/);
  assert.ok(vals,'Не появилась кнопка формирования ведомости');
  const payload=JSON.parse(vals[1]!.replaceAll('&quot;','"'));
  const handoff=await form('prepare-shipment',{...payload,dispatchDate:date});
  assert.ok(handoff.includes('Передать кладовщику'));
  await form('step',{process:'happy',step:'14',ids:ids.join(','),orderScope:payload.orderScope});
  const doc=(await card(ids[0],keeper)).dispatch.document;
  assert.equal(doc.affected,5);
  await call('/shipments/'+doc.id+'/ship',keeper,{});
  for(const id of ids) {
    await transition(id,manager,'N2a');
    const c=await card(id,'admin');
    assert.equal(c.step,17);
    assert.equal(c.documentControl,doc.id);
    assert.ok(c.cells.some((x:any)=>x.field==='signed_original'));
    await call('/lines/'+id,'admin',{field:'signed_original',value:true},c.version,'PATCH');
  }
  await call('/shipments/'+doc.id+'/close','admin',{});
  const end=await pool.query(`select id from line l where id=any($1::uuid[]) and status='closed'
    and signed_original and (select sum(quantity) from stock_move m where m.line_id=l.id and m.kind='expense')=l.quantity`,[ids]);
  assert.equal(end.rowCount,5);
  console.log('HAPPY-1 · 5/5 строк закрыты');
}

try { await snapshots(); await happyCsv(); } finally { await pool.end(); }
