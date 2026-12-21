import {test,expect,type Page} from '@playwright/test';
import {Pool} from 'pg';

test('E01 — 5 шт., две роли продаж, склад, администратор и полная отгрузка',async({browser,page},testInfo)=>{
  test.setTimeout(60000);
  const url=new URL(process.env.DATABASE_URL!);
  expect(url.hostname).toBe('127.0.0.1');
  expect(url.pathname).toMatch(/^\/w1verify_\d+$/);
  const db=new Pool({connectionString:url.href});
  const name='W1-'+Date.now();
  const part='77777777-7777-7777-7777-777777777701';
  const warehouseId='44444444-4444-4444-4444-444444444401';
  const vendor='66666666-6666-6666-6666-666666666604';
  const query=async(sql:string,args:unknown[]=[]) => (await db.query(sql,args)).rows;
  const login=async(user:string,password:string)=>{
    const p=await browser.newPage({storageState:{cookies:[],origins:[]}});
    await p.goto('/login');
    await p.getByTestId('login-name').fill(user);
    await p.getByTestId('login-password').fill(password);
    await p.getByTestId('login-submit').click();
    await expect(p).not.toHaveURL(/\/login$/);
    return p;
  };
  const send=async(p:Page,path:string,data:object,status=200,method='POST')=>{
    const r=await p.request.fetch(path,{method,data,headers:{accept:'application/json'}});
    expect(r.status(),path+' '+(await r.text()).slice(0,200)).toBe(status);
    return r.json();
  };
  try {
    expect((await query('select current_database() db'))[0].db).toBe(url.pathname.slice(1));
    await query("insert into app_user(login,password_hash,full_name,role) select $1,password_hash,$1,role from app_user where login='manager'",[name]);
    const manager=await login('manager','manager123');
    const other=await login(name,'manager123');
    const store=await login('store','store123');
    await manager.goto('/ui/lines/paste-form');
    await manager.getByText('Ввести одну позицию вручную').click();
    await manager.getByTestId('import-name').fill(name);
    await manager.getByTestId('import-qty').fill('5');
    await manager.getByTestId('import-submit').click();
    await manager.waitForURL(/\/lines$/);
    const [row]=await query("select l.id,l.customer_order_id oid from line l join line_fact f using(id) join customer_order o on o.id=l.customer_order_id join app_user a on a.id=o.author_id where f.fact_name=$1 and a.login='manager' and l.author_id=a.id",[name]);
    const id=row.id;
    for(const [field,value] of [['nomenclature_id',part],['sale_price','2000']])
      await send(manager,'/lines/'+id,{field,value},200,'PATCH');
    await send(store,'/stock/moves',{nomenclatureId:part,warehouseId,quantity:'2',kind:'receipt'},201);
    const split=await send(manager,'/supply/available',{lineId:id});
    expect(split.reservedQty).toBe(2);
    expect(split.backorderIds).toHaveLength(1);
    const child=split.backorderIds[0];
    await send(other,'/lines/'+id,{field:'comment',value:'foreign'},403,'PATCH');
    await send(other,'/lines/'+id,{},403,'DELETE');
    await send(other,'/stock/moves',{lineId:id,nomenclatureId:part,warehouseId,kind:'unreserve',quantity:'2'},403);
    await send(manager,'/supply/available',{lineId:id},409);
    await manager.goto('/lines?tasks=all&view=sales');
    await manager.reload();
    await expect(manager.getByTestId('row-'+child)).toContainText('К дозаказу');
    await manager.getByTestId('row-'+child).getByText('К дозаказу',{exact:true}).evaluate(el=>el.scrollIntoView({inline:'center'}));
    await manager.screenshot({path:testInfo.outputPath('split.png')});
    const totals=async()=>query("select sum(quantity)::float qty,sum(quantity*sale_price)::float amount,count(*) filter(where to_order)::int deficit from line where customer_order_id=$1 and not deleted",[row.oid]);
    expect(await totals()).toEqual([{qty:5,amount:10000,deficit:1}]);
    expect(await query('select id from supplier_order where customer_order_id=$1',[row.oid])).toHaveLength(0);
    const order=await send(manager,'/supplier-orders',{lineId:child,supplierId:vendor},201);
    await send(manager,'/supplier-orders/'+order.id+'/confirm',{});
    const mark=(line:string)=>send(store,'/lines/'+line+'/mark',{marked:true});
    await mark(child);
    const receipt=await send(store,'/receipts',{},201);
    await send(store,'/receipts/'+receipt.id+'/post',{});
    await send(store,'/lines/'+child+'/zone',{zoneId:'99999999-9999-9999-9999-999999999902'});
    for(const lineId of [id,child]){
      for(const to of ['assembly','ready_to_ship']){
        const result=await send(store,'/lines/transition',{to,lineId});
        expect(result.processed,JSON.stringify(result)).toBe(1);
      }
      await mark(lineId);
    }
    const sh=await send(store,'/shipments',{},201);
    await send(store,'/shipments/'+sh.id+'/ship',{});
    await manager.reload();
    const shippedRow=manager.getByTestId('row-'+child);
    for(const [key,qty] of [['receivedQty',3],['shippedQty',3],['returnedQty',0]] as const) {
      expect(Number(await shippedRow.locator('[data-movement="'+key+'"]').innerText())).toBe(qty);
    }
    await shippedRow.locator('[data-movement="shippedQty"]').evaluate(el=>el.scrollIntoView({inline:'center'}));
    await manager.screenshot({path:testInfo.outputPath('shipped.png')});
    expect(await totals()).toEqual([{qty:5,amount:10000,deficit:0}]);
    expect(await query("select sum(quantity) filter(where kind='expense')::float shipped,sum(case kind when 'reserve' then quantity when 'unreserve' then -quantity else 0 end)::float held from stock_move where line_id=any($1::uuid[])",[[id,child]])).toEqual([{shipped:5,held:0}]);
    expect(await query('select id from supplier_order where customer_order_id=$1',[row.oid])).toHaveLength(1);
    expect((await (await page.request.get('/lines/'+id,{headers:{accept:'application/json'}})).json()).status).toBe('shipped');
    expect(await query("select id from stock_move where kind='reserve' and author_id is null")).toHaveLength(0);
    // Независимый заказ для отказа до отгрузки.
    await manager.goto('/ui/lines/paste-form');
    await manager.getByText('Ввести одну позицию вручную').click();
    await manager.getByTestId('import-name').fill(name+'-cancel');
    await manager.getByTestId('import-qty').fill('5');
    await manager.getByTestId('import-submit').click();
    await manager.waitForURL(/\/lines$/);
    const [copy]=await query('select id from line_fact where fact_name=$1',[name+'-cancel']);
    for(const [field,value] of [['nomenclature_id',part],['sale_price','2000']])
      await send(manager,'/lines/'+copy.id,{field,value},200,'PATCH');
    const selectedCell='88888888-8888-8888-8888-888888888802';
    const zone='99999999-9999-9999-9999-999999999902';
    await send(store,'/stock/moves',{nomenclatureId:part,warehouseId,cellId:selectedCell,quantity:'2',kind:'receipt'},201);
    await send(store,'/stock/moves',{nomenclatureId:part,warehouseId,cellId:'88888888-8888-8888-8888-888888888801',quantity:'4',kind:'receipt'},201);
    await manager.goto('/supply?filter=all');
    const demand=manager.getByTestId('row-'+copy.id);
    await demand.getByText('Выбрать зону',{exact:true}).click();
    const [beforeReserve]=await query('select version from line where id=$1',[copy.id]);
    const choose=demand.locator('[data-zone="'+zone+'"]');
    await expect(choose).toBeVisible();
    await expect(choose).toContainText('Малый склад · доступно 2');
    await expect(choose).not.toHaveAttribute('data-icon','lock');
    await choose.scrollIntoViewIfNeeded();
    await manager.screenshot({path:testInfo.outputPath('zones.png')});
    const [response]=await Promise.all([manager.waitForResponse(r=>r.url().endsWith('/supply/available')),choose.click()]);
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON()).toEqual({lineId:copy.id,zoneId:zone,version:beforeReserve.version});
    expect(await query("select cell_id,quantity::float qty from stock_move where kind='reserve' and line_id=$1",[copy.id]))
      .toEqual([{cell_id:selectedCell,qty:2}]);
    expect((await send(manager,'/lines/transition',{to:'cancelled',lineId:copy.id})).processed).toBe(1);
    expect(await query('select status,deleted from line where id=$1',[copy.id])).toEqual([{status:'cancelled',deleted:false}]);
    expect(await query('select quantity::float qty,to_order from line where parent_line_id=$1',[copy.id])).toEqual([{qty:3,to_order:true}]);
    expect(await query("select sum(quantity)::float qty from stock_move where kind='unreserve' and line_id=$1",[copy.id])).toEqual([{qty:2}]);
    // W2. Фактическая отгрузка из E01, оплаченный счёт без распределения.
    await query("insert into invoice(number,customer_order_id,kind,status,amount,paid_at) values('E02-01',$1,'outgoing','paid',10000,now())",[row.oid]);
    const urlOrder='/order-actions?order='+row.oid;
    const runAction=async(p:Page,label:string,line?:string)=>{
      const scope=line?p.locator('section[data-line="'+line+'"]'):p.locator('.oa');
      const button=scope.getByRole('button',{name:label,exact:true});
      const loaded=p.waitForEvent('load');
      const [response]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'),button.click()]);
      expect(response.ok(),label+' '+response.status()).toBe(true);
      await loaded;
      await p.waitForLoadState('domcontentloaded');
    };
    store.on('dialog',d=>d.accept());
    manager.on('dialog',d=>d.accept());
    await manager.goto(urlOrder);
    const target=manager.locator('section[data-line="'+child+'"]');
    await target.locator('[name=amount]').fill('2700');
    await runAction(manager,'Распределить оплату',child);
    await expect(target).toContainText('2700.00');
    await manager.locator('[name=title]').fill('Сверить возврат по накладной');
    await manager.locator('[name=assigneeId]').selectOption('11111111-aaaa-1111-1111-111111111103');
    await manager.locator('[name=due]').fill('2026-01-15T10:00');
    await runAction(manager,'Добавить напоминание');
    await expect(manager.locator('.oa-row')).toContainText('Сверить возврат');
    await manager.screenshot({path:testInfo.outputPath('payments.png'),fullPage:true});
    await store.goto(urlOrder);
    await expect(store.locator('.oa')).not.toContainText('2700.00');
    await runAction(store,'Выполнено');
    const stockRow=store.locator('section[data-line="'+child+'"]');
    await stockRow.locator('[name=quantity]').fill('1');
    await stockRow.locator('[data-physical]').check();
    await runAction(store,'Возврат от клиента',child);
    await runAction(store,'Принять возврат',child);
    await manager.reload();
    await runAction(manager,'Оформить возврат поставщику',child);
    await store.reload();
    await store.screenshot({path:testInfo.outputPath('supplier-return.png'),fullPage:true});
    await runAction(store,'Подтвердить передачу поставщику',child);
    await expect(stockRow).toContainText('Передан поставщику');
    await runAction(store,'Закрыть возврат',child);
    expect(await query("select sum(quantity) filter(where kind='expense')::float shipped,sum(quantity) filter(where kind='return')::float received,sum(quantity) filter(where kind='write_off')::float sent from stock_move where line_id=any($1::uuid[])",[[id,child]])).toEqual([{shipped:5,received:1,sent:1}]);
  } finally {await db.end();}
});
