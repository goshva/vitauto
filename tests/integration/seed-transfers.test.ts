import {test,expect} from 'bun:test';
import {pool} from '../../src/db.ts';
import {seedRefs,seedExtra} from '../../db/seed.ts';
import {seedTransfers} from '../../db/seed-transfers.ts';
import {seedPicking} from '../../db/seed-picking.ts';
import {request,USERS} from '../helpers/request.ts';

async function seed(){
  const db=await pool.connect();
  try {
    await db.query('begin');
    const count=await seedTransfers(db);
    await db.query('commit');
    return count;
  } catch(e) {await db.query('rollback');throw e;}
  finally {db.release();}
}

test('Карточка свечи и состав заказа загружаются отдельно, количество не суммируется',async()=>{
  await seedRefs();
  await seedExtra.clear();
  await seed();
  const {rows:[line]}=await pool.query(`select id from line_view
    where "internalOrderNumber"='ДЕМО-ПЕР-01' and "nomenclatureArticle"='SPK-IR-001'`);
  const base='/ui/lines/'+line.id;
  const card=await (await request(base+'/card',{},'manager')).json() as any;
  expect(card.itemCount).toBe(4);
  expect(card.parts).toBeUndefined();
  expect(card.item).toMatchObject({article:'SPK-IR-001',unit:'шт'});
  expect(Number(card.item.quantity)).toBe(4);
  const items=await (await request(base+'/order-items',{},'manager')).json() as
    Array<{id:string;position:string;article:string;quantity:string;unit:string}>;
  expect(items).toHaveLength(4);
  expect(items.find(item=>item.id===line.id)?.position).toBe(card.position);
  expect(items.map(item=>[item.article,Number(item.quantity),item.unit]).sort()).toEqual([
    ['ANT-G12-5L',1,'л'],['FLT-CAB-001',3,'шт'],['FLT-OIL-001',2,'шт'],['SPK-IR-001',4,'шт'],
  ]);
});

for (const sender of ['manager','admin']) test(sender+' · M12 передаёт одну готовую строку без списания, K5 списывает четыре свечи ровно один раз',async()=>{
  await seedRefs();
  await seedExtra.clear();
  await seed();
  const {rows}=await pool.query("select id,process_step from line where internal_order_number='ДЕМО-ПЕР-01'");
  const id=rows.find(l=>l.process_step===7).id;
  const waiting=rows.find(l=>l.process_step===8).id;
  const card=async (line=id,role='manager')=>
    await (await request('/ui/lines/'+line+'/card',{},role)).json() as any;
  const post=async (url:string,role:string,body:object,match?:string)=>{
    const res=await request(url,{method:'POST',headers:{'content-type':'application/json',
      ...(match?{'if-match':match}:{})},body:JSON.stringify({confirmed:true,...body})},role);
    return {status:res.status,data:await res.json() as any};
  };
  const transfer=async(role='storekeeper')=>{
    for (const action of ['seen','done']) {
      const c=await card(id,role);
      expect(c.transfer.canAct).toBe(true);
      const r=await post('/ui/lines/'+id+'/transfer',role,{action,version:c.version,taskId:c.transfer.id});
      expect(r.status,JSON.stringify(r.data)).toBe(200);
    }
  };
  const advance=async(role='manager')=>{
    const c=await card();
    return post('/lines/step',role,{dir:'next',line:{id,version:c.version,process:c.process,step:c.step}});
  };
  const draft=async(line:string)=>post('/ui/lines/'+line+'/shipment',sender,
    {number:'',date:'2026-12-17'},String((await card(line)).version));
  await transfer();
  expect((await advance()).status).toBe(200);
  expect((await draft(id)).status).toBe(409);
  await transfer(sender==='admin'?'admin':'storekeeper');
  expect((await card(id,sender)).shipment.automatic).toBe(true);
  expect((await draft(waiting)).status).toBe(409);
  expect((await advance()).status).toBe(409);
  const result=await draft(id);
  expect(result.status,JSON.stringify(result.data)).toBe(200);
  const doc=result.data.id;
  expect(result.data.number).toMatch(/^ОТ-\d+$/);
  const issue=(role:string,match?:string)=>post('/shipments/'+doc+'/ship',role,{},match);
  const list=async()=> (await request('/documents/shipments?document='+doc,{headers:{accept:'text/html'}},'storekeeper')).text();
  expect(await list()).not.toContain('/shipments/'+doc+'/ship');
  expect((await issue('admin')).status).toBe(403);
  expect((await issue('storekeeper')).status).toBe(409);
  expect((await advance('storekeeper')).status).toBe(403);
  const sent=await advance(sender);
  expect(sent.data).toMatchObject({status:'ready_to_ship',step:9});
  expect((await pool.query("select author_id from shipment where id=$1",[doc])).rows[0].author_id).toBe(USERS[sender]);
  expect(await list()).toContain('/shipments/'+doc+'/ship');
  const keeper=await card(id,'storekeeper');
  expect(keeper.dispatch.issue).toBe(true);
  expect(keeper.dispatch.document.affected).toBe(1);
  expect((await pool.query('select id from line where shipment_doc_id=$1',[doc])).rows).toEqual([{id}]);
  const balance=async()=> (await pool.query(`select b.on_hand::int qty,b.reserved::int held from line l
    join stock_balance b on b.cell_id=l.cell_id and b.batch_id=l.batch_id and b.nomenclature_id=l.nomenclature_id
    where l.id=$1`,[id])).rows[0];
  expect(await balance()).toEqual({qty:4,held:4});
  expect((await issue('manager')).status).toBe(403);
  const issuer=sender==='admin'?'admin':'storekeeper';
  expect((await card(id,issuer)).dispatch.issue).toBe(true);
  expect((await issue('admin',id+'/0')).status).toBe(409);
  expect((await issue('storekeeper',id+'/0')).status).toBe(409);
  expect((await advance('storekeeper')).status).toBe(403);
  const shipped=await issue(issuer,id+'/'+keeper.version);
  expect(shipped.status,JSON.stringify(shipped.data)).toBe(200);
  expect((await issue(issuer,id+'/'+keeper.version)).status).toBe(409);
  expect((await pool.query(`select entity from audit_log where user_id=$1 and role=$2 and
    ((entity='shipment' and entity_id=$3 and new_value='shipped') or
     (entity='line' and entity_id=$4 and details->>'shipment'=$3::uuid::text and action='step'))`,
    [USERS[issuer],issuer,doc,id])).rowCount).toBe(2);
  expect((await issue('storekeeper')).status).toBe(409);
  const receipt=await card();
  expect(receipt.step).toBe(10);
  expect(receipt.customerReceipt.canConfirm).toBe(true);
  expect(receipt.route.current.roles).toBe('Менеджер');
  expect(receipt.route.blocks).toEqual([]);
  const tasks=async()=> {
    const html=await (await request('/lines?tasks=mine',{headers:{accept:'text/html'}},'manager')).text();
    return html.split('</tr>').find(row=>row.includes('data-testid="row-'+id+'"')) ?? '';
  };
  const label='title="N2a · Подтвердить получение клиентом">Подтвердить получение клиентом</span>';
  expect(await tasks()).toContain(label);
  expect(await list()).not.toContain('/shipments/'+doc+'/close');
  expect((await post('/shipments/'+doc+'/close','admin',{})).status).toBe(409);
  const confirm=(role:string)=>post('/lines/step',role,{dir:'next',
    line:{id,version:receipt.version,process:receipt.process,step:receipt.step},
    customerReceipt:{received:true,method:'Телефон',comment:'Получены все четыре свечи'}});
  expect((await advance()).status).toBe(409);
  expect((await card(id,sender)).customerReceipt.canConfirm).toBe(true);
  expect((await advance(sender)).status).toBe(409);
  for (const role of ['storekeeper','mechanic']) {
    expect((await card(id,role)).customerReceipt.canConfirm).toBe(false);
    expect((await confirm(role)).status).toBe(403);
  }
  const before=await card(waiting);
  const received=await confirm(sender);
  expect(received.status,JSON.stringify(received.data)).toBe(200);
  expect(received.data).toMatchObject({step:11,status:'shipped'});
  expect((await confirm(sender)).status).toBe(409);
  expect((await card(waiting)).version).toBe(before.version);
  expect(await tasks()).not.toContain(label);
  expect(await list()).toContain('/shipments/'+doc+'/close');
  expect((await card()).received).toMatchObject({method:'Телефон',comment:'Получены все четыре свечи'});
  expect((await pool.query(`select user_id,role,comment from audit_log where entity_id=$1 and field='process_step'
    and details->'customerReceipt'->>'received'='true' and details->'customerReceipt'->>'shipment'=$2`,[id,doc])).rows).toEqual([{
      user_id:USERS[sender],role:sender,comment:sender==='admin'?'Администратор отметил получение товара клиентом на N2a.':null
    }]);
  expect(await balance()).toEqual({qty:0,held:0});
  expect((await pool.query("select quantity::int qty from stock_move where line_id=$1 and kind='expense'",[id])).rows).toEqual([{qty:4}]);
});

test('Выбор открывает одно видимое перемещение, просмотр не затрагивает соседние задания и остатки',async()=>{
  await seedRefs();
  await seedExtra.clear();
  await seed();
  const {rows}=await pool.query(`select l.id,l.version,t.id as "taskId",l.process_step from line l
    join zone_task t on t.line_id=l.id where l.internal_order_number='ДЕМО-ПЕР-01'`);
  const hidden=rows.find(l=>l.process_step===7);
  for (const action of ['seen','done']) {
    const r=await request('/ui/lines/'+hidden.id+'/transfer',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({taskId:hidden.taskId,version:hidden.version,action,confirmed:true})},'storekeeper');
    expect(r.status).toBe(200);
  }
  const form={view:'sales',tasks:'mine'};
  const post=(path:string,params:Record<string,string>,role='storekeeper')=>request('/ui/lines/'+path,
    {method:'POST',body:new URLSearchParams({...form,...params})},role);
  const panel=await (await post('select-page',{ids:rows.map(l=>l.id).join(','),selected:'true'})).text();
  expect(panel).toContain('Снять выбор со скрытых (1)');
  expect(panel).toContain('Осталось просмотреть 3');
  expect(panel).not.toContain('hx-post="/ui/lines/review-transfers"');
  const id=panel.match(/data-testid="review-transfers" data-line="([^"]+)"/)![1]!;
  const item=rows.find(l=>l.id===id);
  expect(item).toBeDefined();
  expect(item).not.toBe(hidden);
  const moves=async()=> (await pool.query('select count(*) from stock_move')).rows[0].count;
  const before=await moves();
  const base='/ui/lines/'+id;
  for (const path of ['/card','/order-items'])
    expect((await request(base+path,{},'storekeeper')).status).toBe(200);
  expect((await pool.query('select seen_at from zone_task where id=$1',[item.taskId])).rows[0].seen_at).toBeNull();
  const mark=(version=item.version,role='storekeeper')=>request(base+'/transfer',{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify({taskId:item.taskId,version,action:'seen',confirmed:true})},role);
  expect((await mark(item.version,'manager')).status).toBe(403);
  expect((await mark(item.version+1)).status).toBe(409);
  expect((await mark()).status).toBe(200);
  expect((await mark()).status).toBe(409);
  expect(await moves()).toBe(before);
  const seen=await pool.query(`select 1 from zone_task where line_id=any($1::uuid[]) and seen_by=$2
    and seen_at is not null and done_at is null`,[rows.map(l=>l.id),USERS.storekeeper]);
  expect(seen.rowCount).toBe(1);
});

test('ДЕМО-КОМПЛ-02 · одна ведомость на пять подтверждённых строк, затем общая передача на K5',async()=>{
  await seedRefs();
  await seedExtra.clear();
  const db=await pool.connect();
  try { await seedPicking(db); } finally { db.release(); }
  const {rows}=await pool.query(`select l.id,o.order_key from line l join line_order_scope o using(id)
    where l.internal_order_number='ДЕМО-КОМПЛ-02'`);
  expect(rows.length).toBe(5);
  const ids=rows.map(l=>l.id);
  const form=(path:string,params:Record<string,string>,role='manager')=>request('/ui/lines/'+path,
    {method:'POST',body:new URLSearchParams({view:'sales',tasks:'all',orderKey:rows[0].order_key,...params})},role);
  const select=(role='manager')=>form('select-page',{ids:ids.join(','),selected:'true'},role);
  const advance=async(step:number,role='manager')=>{
    const r=await form('step',{ids:ids.join(','),step:String(step),process:'stock',confirmed:'true'},role);
    expect(r.status,r.ok?'':await r.text()).toBe(200);
  };
  await select('storekeeper');
  await advance(6,'storekeeper');
  for (const step of [7,8]) {
    const tasks=await pool.query(`select t.id,t.line_id,l.version from line l join zone_task t on t.line_id=l.id
      where l.id=any($1::uuid[]) and t.done_at is null`,[ids]);
    expect(tasks.rowCount).toBe(5);
    for (const t of tasks.rows) {
      if (step===8 && t===tasks.rows[4])
        expect(await (await select()).text()).not.toContain('data-testid="prepare-shipment"');
      for (const action of ['seen','done']) {
        const r=await request('/ui/lines/'+t.line_id+'/transfer',{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({action,taskId:t.id,version:t.version,confirmed:true})},'storekeeper');
        expect(r.status,r.ok?'':await r.text()).toBe(200);
      }
    }
    if (step===7) { await select(); await advance(7); }
  }
  await pool.query("update line set planned_shipment_date='2026-12-17',planned_shipment_number='ОТ-ПЛАН-17' where id=$1",[ids[0]]);
  const panel=await (await select()).text();
  expect(panel).toContain('id="dispatch-date" required value="2026-12-17" readonly');
  expect(panel).toContain('ОТ-ПЛАН-17');
  expect(panel).toContain('Готовы к оформлению ведомости · 5 из 5');
  expect(panel).toContain('Сформировать ведомость (5)');
  const vals=panel.match(/data-testid="prepare-shipment"[^>]*hx-vals="([^"]+)"/)![1]!;
  const payload={...JSON.parse(vals.replaceAll('&quot;','"')),dispatchDate:'2026-12-17'};
  expect((await form('prepare-shipment',payload,'storekeeper')).status).toBe(403);
  const stale=JSON.parse(payload.items);
  stale[0].version++;
  expect((await form('prepare-shipment',{...payload,items:JSON.stringify(stale)})).status).toBe(409);
  expect((await form('prepare-shipment',{...payload,article:'SPK-IR-001'})).status).toBe(409);
  await pool.query("update line set planned_shipment_number='ОТ-ДРУГОЙ' where id=$1",[ids[1]]);
  expect((await form('prepare-shipment',payload)).status).toBe(409);
  expect((await pool.query("select id from shipment where number='ОТ-ПЛАН-17'")).rowCount).toBe(0);
  await pool.query("update line set planned_shipment_number=null where id=$1",[ids[1]]);
  const r=await form('prepare-shipment',payload);
  const html=await r.text();
  expect(r.status,html.slice(0,200)).toBe(200);
  expect(html).toContain('Ведомость № ОТ-ПЛАН-17');
  expect(html).toContain('Готовы к переходу · 5 из 5');
  expect((await form('prepare-shipment',payload)).status).toBe(409);
  await advance(8);
  const docs=await pool.query(`select s.id,s.status,count(*)::int as qty from line l join shipment s on s.id=l.shipment_doc_id
    where l.process_step=9 and l.id=any($1::uuid[]) and s.date::date='2026-12-17' group by s.id`,[ids]);
  expect(docs.rows).toHaveLength(1);
  expect(docs.rows[0]).toMatchObject({status:'new',qty:5});
  // Две старые отметки другого заказа не должны блокировать выбор пяти строк в открытом заказе.
  const other=(await pool.query("select id from line where internal_order_number='ДЕМО-КОМПЛ-01' limit 2")).rows.map(l=>l.id);
  const mark=(ids:string[])=>request('/ui/lines/select-page',{method:'POST',
    body:new URLSearchParams({view:'sales',tasks:'all',ids:ids.join(','),selected:'true'})},'storekeeper');
  expect((await mark(other)).status).toBe(200);
  const opened=await (await request('/lines?tasks=all&orderKey='+rows[0].order_key,
    {headers:{accept:'text/html'}},'storekeeper')).text();
  expect(opened).toContain('data-marked-count="0"');
  const refreshedPanel=await request('/ui/lines/panel?tasks=all&orderKey='+rows[0].order_key,{},'storekeeper');
  expect(await refreshedPanel.text()).toContain('data-marked-count="0"');
  expect((await pool.query('select line_id from line_selection where actor_id=$1',[USERS.storekeeper]))
    .rows.map(l=>l.line_id).sort()).toEqual([...other].sort());
  expect((await mark(ids)).status).toBe(409);
  expect((await form('select-page',{ids:other.join(','),selected:'true'},'storekeeper')).status).toBe(409);
  const direct=await select('storekeeper');
  expect(await direct.text()).toContain('data-marked-count="5" data-hidden-marked="0"');
  await form('select-page',{ids:ids.join(','),selected:'false'},'storekeeper');
  expect((await mark(other)).status).toBe(200);
  const single=await form(ids[0]+'/toggle',{selected:'true'},'storekeeper');
  expect(await single.text()).toContain('выбрано 1 из 5');
  expect((await mark(other)).status).toBe(409);
  const full=await (await select('storekeeper')).text();
  expect(full).toContain('data-marked-count="5" data-hidden-marked="0"');
  expect(full).toContain('href="/documents/shipments?document='+docs.rows[0].id+'"');
  expect(full).not.toContain('data-testid="step-next"');
  expect((await pool.query('select line_id from line_selection where actor_id=$1',[USERS.storekeeper]))
    .rows.map(l=>l.line_id).sort()).toEqual([...ids].sort());
  expect((await pool.query("select 1 from stock_move where line_id=any($1::uuid[]) and kind='expense'",[ids])).rowCount).toBe(0);
  const ship=async(role:string)=>request('/shipments/'+docs.rows[0].id+'/ship',{method:'POST'},role);
  expect((await ship('manager')).status).toBe(403);
  const issued=await ship('storekeeper');
  expect(issued.status,issued.ok?'':await issued.text()).toBe(200);
  expect((await pool.query(`select l.id from line l join stock_move m on m.line_id=l.id
    where l.id=any($1::uuid[]) and l.process_step=10 and m.kind='expense' and m.quantity=l.quantity`,[ids])).rowCount).toBe(5);
});

test('Демо · новые и просмотренные перемещения проходят до конца без дублей',async()=>{
  await seedRefs();
  await seedExtra.clear();
  expect(await seed()).toBe(8);
  const {rows}=await pool.query(`select t.*,l.version from zone_task t join line l on l.id=t.line_id
    order by t.seen_at nulls first,t.process_step`);
  expect(rows.map(t=>t.process_step)).toEqual([4,6,7,8,4,6,7,8]);
  expect(rows.filter(t=>t.seen_at)).toHaveLength(4);
  // Как в ДЕМО-ПЕР-02: дефицит без партии в A-01 при полном резерве конкретной партии.
  const oil=rows.find(t=>t.seen_at && t.process_step===4);
  await pool.query(`insert into stock_move(nomenclature_id,warehouse_id,cell_id,kind,quantity)
    values($1,$2,$3,'expense',1)`,[oil.nomenclature_id,oil.warehouse_id,oil.source_cell]);
  expect((await pool.query(`select sum(on_hand-reserved)::int as free from stock_balance
    where nomenclature_id=$1`,[oil.nomenclature_id])).rows[0].free).toBe(-1);
  for (const t of rows) {
    for(const action of t.seen_at?['done']:['seen','done']) {
      const r=await request('/ui/lines/'+t.line_id+'/transfer',{method:'POST',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({taskId:t.id,version:t.version,action,confirmed:true})},'storekeeper');
      expect(r.status,await r.text()).toBe(200);
    }
  }
  expect(await seed()).toBe(0);
  const done=await pool.query(`select t.id from zone_task t join stock_balance s on s.batch_id=t.batch_id
    and s.nomenclature_id=t.nomenclature_id and s.cell_id=t.target_cell
    where t.done_at is not null and s.on_hand=t.quantity and s.reserved=t.quantity`);
  expect(done.rowCount).toBe(8);
  expect((await pool.query(`select on_hand::int as qty from stock_balance where nomenclature_id=$1
    and warehouse_id=$2 and cell_id=$3 and batch_id is null`,
    [oil.nomenclature_id,oil.warehouse_id,oil.source_cell])).rows).toEqual([{qty:-1}]);
});
