import {chromium,expect,type Page,type Locator} from '@playwright/test';
import {Pool} from 'pg';
import {mkdirSync} from 'node:fs';
const url=new URL(process.env.DATABASE_URL!);
if(!/^\/waveui_\d+$/.test(url.pathname)||url.hostname!=='127.0.0.1')throw Error('Требуется временная копия');
const db=new Pool({connectionString:url.href,options:'-c default_transaction_read_only=on'});
const sql=async(s:string,v:unknown[]=[]) => (await db.query(s,v)).rows;
const rows=await sql(`select l.*,o.number from line l join customer_order o on o.id=l.customer_order_id
 where o.number like 'WAVE-%' order by l.quantity desc`);
const tag=(i:number)=>'WAVE-'+String(i).padStart(2,'0');
const order=(i:number)=>rows.filter(l=>l.number===tag(i));
const line=(i:number)=>order(i)[0];
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,args:['--no-proxy-server']});
const folder='reports/waves-ui';
mkdirSync(folder,{recursive:true});
let current:Page;
let scenario=0;
const errors:string[]=[];
let fails=0;
const login=async(user:string)=>{
 const p=await browser.newPage({baseURL:'http://127.0.0.1:'+process.env.PORT,viewport:{width:1580,height:990},locale:'ru-RU'});
 p.setDefaultTimeout(4800);
 p.on('dialog',d=>d.accept());
 p.on('pageerror',e=>errors.push(e.stack||e.message));
 p.on('response',r=>{if(r.status()>=400&&!(scenario===8&&r.status()===409&&r.url().includes('/shipments/')))errors.push(user+' '+r.status()+' '+new URL(r.url()).pathname)});
 await p.goto('/login');
 await p.getByTestId('login-name').fill(user);
 await p.getByTestId('login-password').fill(user+'123');
 await p.getByTestId('login-submit').click();
 await expect(p).not.toHaveURL(/\/login$/);
 return p;
};
try{
 const [m,k,a]=await Promise.all(['manager','store','admin'].map(login)) as [Page,Page,Page];

 const shot=async(name:string)=>current.screenshot({path:folder+'/'+tag(scenario)+name+'.png',fullPage:false});
 const go=async(p:Page,path:string)=>{current=p;await p.goto(path);await expect(p).not.toHaveURL(/login/);};
 const step=async(i:number,fn:()=>Promise<void>)=>{
   if(process.argv.length>2&&!process.argv.slice(2).includes(String(i)))return;
   scenario=i;
   try{await fn();await shot('');console.log('PASS',tag(i))}
   catch(e){fails++;console.log('FAIL',tag(i),String(e).slice(0,900));await shot('-error').catch(()=>{});}
 };
 const row=(p:Page,l:any)=>p.getByTestId('row-'+l.id);
 const pos=(p:Page,l:any)=>p.locator('section[data-line="'+l.id+'"]');
 const ops=async(p:Page,i:number)=>{
   await go(p,'/order-actions?search='+tag(i));
   await p.getByRole('link',{name:tag(i),exact:true}).last().click();
   await expect(pos(p,line(i))).toBeVisible();
 };
 const updated=async(p:Page,b:Locator)=>{
   await Promise.all([p.waitForEvent('domcontentloaded',{timeout:6000}),b.click()]);
   await p.waitForLoadState('load');
 };
 const act=(p:Page,text:string,l?:any)=>updated(p,(l?pos(p,l):p.locator('.oa')).getByRole('button',{name:text,exact:true}));
 const queue=()=>go(m,'/supply?filter=all');
 const grid=(p:Page)=>go(p,'/lines?tasks=all&view=sales');
 const match=async(l:any,article:string,change=false)=>{
   const r=row(m,l);
   await expect(r).toContainText('Срочно');
   await r.getByText(change?'Исправить подбор':'Опознать деталь',{exact:true}).click();
   const form=r.locator('.supply-match');
   await form.locator('input').fill(article);
   await expect(form.locator('option').filter({hasText:article})).toHaveCount(1);
   await form.locator('select').selectOption({index:1});
   await shot('-pick');
   await updated(m,form.locator('button'));
   await expect(r.locator('td').nth(2)).toContainText(article);
   await r.scrollIntoViewIfNeeded();
 };
 await step(1,async()=>{
   await queue();
   await match(order(1)[0],'WAVE-22-A');
   await match(order(1)[1],'WAVE-01-A');
 });
 await step(18,async()=>{
   await queue();await match(line(18),'WAVE-01-A');await match(line(18),'WAVE-18-A',true);
 });
 await step(2,async()=>{
   await grid(m);
   const widths=await m.locator('.canon-lines').evaluate((table:any)=>[Array.from(table.tHead.rows[0].cells).reduce((n:number,c:any)=>n+c.colSpan,0),table.tHead.rows[1].cells.length,table.tBodies[0].rows[0].cells.length]);
   expect(new Set(widths).size).toBe(1);
   const [first,second]=order(2);
   const edit=async(l:any,key:string,value:string)=>{
     const r=row(m,l);const button=r.locator('[data-field="'+key+'"]');
     await button.click();
     const input=r.locator('.inline-line-editor [name=value]');
     await input.fill(value);await input.press('Enter');
     await m.locator('dialog[open] [data-choice=apply]').click();
     await expect(button).toHaveAttribute('data-value',new RegExp('^'+value+'0*$|^'+value+'[.]0+$'));
   };
   await edit(first,'coefficient','1.5');
   await expect(row(m,first).locator('[data-field=sale_price]')).toContainText('2400');
   await edit(second,'coefficient','1.5');
   await expect(row(m,second).locator('[data-field=sale_price]')).toContainText('1500');
   await shot('-price');await edit(first,'sale_price','1800');
   await expect(row(m,first).locator('[data-field=coefficient]')).toContainText('1.8');
   await row(m,first).locator('[data-field=coefficient]').scrollIntoViewIfNeeded();
 });
 for(const i of [3,15])await step(i,async()=>{
    await queue();const r=row(m,line(i));await r.getByText('Выбрать зону',{exact:true}).click();
    const choices=r.locator('[data-zone]');
    await expect(choices).toHaveCount(i===3?1:6);
    await choices.first().scrollIntoViewIfNeeded();await shot('-zones');
    await updated(m,choices.filter({hasText:i===3?'Малый склад':'Большой склад'}));
    await expect(r.locator('td').nth(5)).toHaveText(i===3?'2':'3');
    const parts=await sql('select quantity::float q from line where parent_line_id=$1 and to_order',[line(i).id]);
    expect(parts).toEqual([{q:i===3?3:6}]);await r.scrollIntoViewIfNeeded();
 });
 for(const i of [4,5])await step(i,async()=>{
   await queue();const r=row(m,line(i));
   await r.getByText('Выбрать поставщика',{exact:true}).click();
   const last=r.locator('td').last();
   await expect(last.locator('[data-offer]')).toHaveCount(3);
   if(i===5){await expect(last).toContainText('WAVE-17');await expect(last).toContainText('WAVE-05-B')}
   const choice=last.locator('details').filter({has:m.locator('[data-days="1"]')}).last();
   await choice.locator('summary').click();await choice.scrollIntoViewIfNeeded();await shot('-offers');
   await updated(m,choice.locator('[data-offer]'));
   await expect(r).toContainText('Бета Снаб');
   await r.scrollIntoViewIfNeeded();
   const [linked]=await sql('select cost_price::float cost,supplier_order_id from line where id=$1',[line(i).id]);
   expect(linked.cost).toBe(1100);expect(linked.supplier_order_id).toBeTruthy();
 });
 await step(6,async()=>{
   await ops(k,6);const section=pos(k,line(6));
   await section.locator('[name=zoneId]').selectOption({label:'Большой склад'});
   await shot('-zone');await act(k,'Провести приёмку по всему документу',line(6));
   await expect(section.locator('[name=zoneId]')).toHaveCount(0);
   await expect(section).toContainText('принято 4');await expect(section).toContainText('Большой склад');
   expect((await sql('select v."receivedQty"::float n,z.code from line l join line_view v using(id) join warehouse_zone z on z.id=l.zone_id where l.id=$1',[line(6).id]))[0]).toEqual({n:4,code:'BG'});
 });
 await step(7,async()=>{
   await ops(k,7);await expect(k.locator('.oa')).toContainText('проверить комплект');
   await shot('-reminder');
   for(const l of order(7)){
     await go(k,'/line?card='+l.id);
     const btn=k.getByRole('button',{name:'Подтвердить комплектацию',exact:true});
     await btn.waitFor();await shot('-picking');
     await btn.click();
     await k.locator('dialog[open] [data-choice=apply]').click();
     await expect.poll(async()=> (await sql('select process_step from line where id=$1',[l.id]))[0].process_step).toBe(13);
   }
   await ops(k,7);await act(k,'Выполнено');await expect(k.locator('.oa')).not.toContainText('проверить комплект');
 });
 await step(8,async()=>{
    await ops(k,8);const section=pos(k,line(8));
    const select=section.locator('[name=zoneId]');
    await select.selectOption({label:'Малый склад'});
    await section.getByRole('button',{name:'Отгрузить всю ведомость'}).click();
    await expect(section.locator('output').first()).not.toBeEmpty();
    await shot('-blocked');
    await select.selectOption({label:'Зона укомплектованных'});
    await act(k,'Отгрузить всю ведомость',line(8));
    await expect(section).toContainText('Отгружено 2');
 });
 await step(9,async()=>{
   await ops(k,9);const l=line(9);
   await pos(k,l).locator('[name=quantity]').fill('1');
   await pos(k,l).locator('[data-physical]').check();await shot('-amount');
   await act(k,'Возврат от клиента',l);await act(k,'Принять возврат',l);
   await expect(pos(k,l)).toContainText('Принят');
   await expect(pos(k,l)).toContainText('возвращено 1');
 });
 await step(10,async()=>{
    const l=line(10);await ops(m,10);
    await act(m,'Оформить возврат поставщику',l);await shot('-request');
    await ops(k,10);await act(k,'Подтвердить передачу поставщику',l);
    await expect(pos(k,l)).toContainText('Передан поставщику');
    await expect(pos(k,l).getByText('Подтвердить передачу поставщику')).toHaveCount(0);
    await act(k,'Закрыть возврат',l);
    await expect(pos(k,l)).toContainText('Закрыт');
    expect((await sql("select sum(quantity)::float q from stock_move where kind='write_off' and line_id=$1",[l.id]))[0].q).toBe(1);
 });
 await step(11,async()=>{
   const l=line(11);await ops(m,11);const section=pos(m,l);
   await expect(section).toContainText('1500.00');
   await section.locator('[name=amount]').fill('2500');
   await act(m,'Распределить оплату',l);
   await expect(section).toContainText('4000.00');await shot('-paid');
   const reverse=section.locator('form').filter({hasText:'2500.00'}).getByRole('button',{name:'Отменить распределение'});
   await updated(m,reverse);await expect(section).toContainText('1500.00');
   await ops(k,11);await expect(k.locator('.oa')).not.toContainText('1500.00');
   await expect(k.locator('[name=amount]')).toHaveCount(0);
 });
 await step(12,async()=>{
   await ops(m,12);await expect(pos(m,order(12)[1])).toContainText('позиция отменена');
   await act(m,'Отказ клиента',line(12));await expect(pos(m,line(12))).toContainText('позиция отменена');
   expect(await sql('select id from line where customer_order_id=$1 and not deleted and status=\'cancelled\'',[line(12).customer_order_id])).toHaveLength(2);
 });
 await step(13,async()=>{
    const l=line(13);await grid(m);
    await expect(row(m,l)).toBeAttached();await expect(row(m,l).locator('.edit-grid-value')).toHaveCount(0);
    await row(m,l).scrollIntoViewIfNeeded();await shot('-readonly');
    await ops(m,13);await expect(pos(m,l).getByText('Отказ клиента')).toHaveCount(0);
    await expect(pos(m,l)).toContainText('только его владелец');
    await expect(pos(m,l).getByRole('button',{name:'Снять резерв'})).toHaveCount(0);
    await shot('-manager');
    await grid(a);const edit=row(a,l).locator('[data-field=comment]');
    await edit.click();await expect(a.locator('.inline-line-editor')).toBeVisible();
    await shot('-admin');await a.keyboard.press('Escape');
    await ops(a,13);await expect(pos(a,l).getByRole('button',{name:'Отказ клиента'})).toBeVisible();
    await expect(pos(a,l)).toContainText('Резерв 2');await shot('-owner');
    await act(a,'Снять резерв',l);
    await expect(pos(a,l)).toContainText('Резерв 0');
    await expect(pos(a,l).getByRole('button',{name:'Снять резерв'})).toHaveCount(0);
 });
 await step(14,async()=>{
   await ops(m,14);const section=pos(m,line(14));
   for(const text of ['10000.00','5000.00','Закрыт','принято 5','Передано поставщику 1','Отгружено 5','возвращено 1'])await expect(section).toContainText(text);
   await shot('-documents');
   await grid(m);const r=row(m,line(14));
   for(const [key,n] of [['receivedQty',5],['shippedQty',5],['returnedQty',1]] as const){
     const cell=r.locator('[data-movement="'+key+'"]');
     await cell.scrollIntoViewIfNeeded();expect(Number(await cell.innerText())).toBe(n);
   }
 });
 await step(16,async()=>{
   await queue();
   for(const l of order(16)){
     const r=row(m,l);await r.getByText(tag(16),{exact:true}).click();
     await expect(r).toContainText(Number(l.quantity)===2?'WAVE-16-P1':'WAVE-16-P2');
     await r.scrollIntoViewIfNeeded();
   }
 });
 await step(17,async()=>{
    await ops(a,17);await expect(pos(a,line(17))).toContainText('Отгружено 2');
    await shot('-history');
    await queue();const r=row(m,line(5));await r.locator('td').nth(8).locator('summary').first().click();
    await expect(r).toContainText('WAVE-17-R');await r.locator('td').nth(8).scrollIntoViewIfNeeded();
 });
 await step(19,async()=>{
   const l=line(19);
   const card=async(p:Page)=>{
     await grid(p);
     await row(p,l).locator('a.line-quick').click();
     await expect(p.locator('#line-card-title')).toContainText('WAVE-19');
     const box=p.locator('.card-returns');
     await expect(box).toBeVisible();
     await expect(box.locator('[data-intake]')).toHaveCount(0);
     return box;
   };
   const perform=async(p:Page,name:string)=>{
     const response=p.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname.startsWith('/returns'));
     await p.locator('.card-returns').getByRole('button',{name,exact:true}).click();
     const res=await response;
     expect(res.ok(),await res.text()).toBe(true);
   };
   const checkStock=async(qty:number)=>{
     const [facts]=await sql(`select b.on_hand::float qty,v."shippedQty"::float shipped,v."returnedQty"::float returned,
       l.shipment_doc_id,l.return_id from line l join line_view v on v.id=l.id
       join stock_balance b on b.nomenclature_id=l.nomenclature_id and b.warehouse_id=l.warehouse_id
       and b.cell_id=l.cell_id and b.batch_id is not distinct from l.batch_id where l.id=$1`,[l.id]);
     expect(facts).toEqual({qty,shipped:0,returned:0,shipment_doc_id:null,return_id:null});
   };
   const create='Оформить возврат поставщику',give='Подтвердить передачу поставщику',close='Закрыть возврат';
   const manager=await card(m);
   await expect(manager).toContainText('WAVE-19-P1');
   await expect(manager).toContainText('WAVE-19-R');
   await expect(manager.locator('input[name=quantity]')).toHaveValue('4');
   await manager.locator('input[name=quantity]').fill('2');
   await shot('-manager');
   await perform(m,create);
   await expect(manager).toContainText(give);
   await checkStock(4);
   await manager.locator('a[href^="/documents/returns/"]').click();
   await expect(m.locator('table')).toContainText('Опора двигателя');
   await expect(m.locator('table')).toContainText('2.000');
   await shot('-document');
   const keeper=await card(k);
   await expect(keeper).toContainText(give);
   await shot('-store');
   await perform(k,give);
   await expect(keeper).toContainText(close);
   await checkStock(2);
   const admin=await card(a);
   await expect(admin).toContainText(close);
   await shot('-admin');
   await perform(a,close);
   await expect(admin.locator('input[name=quantity]')).toHaveValue('2');
   await shot('-balance');
   await card(k);await perform(k,create);await expect(keeper).toContainText(give);
   await card(a);await perform(a,give);await expect(admin).toContainText(close);
   await card(m);await perform(m,close);
   await expect(manager).toContainText('Передано поставщику 4');
   await expect(manager.locator('button')).toHaveCount(0);
   await checkStock(0);
   const docs=await sql(`select d.number,d.status,d.kind,d.source_return_id,i.quantity::float qty,
     i.supplier_order_id=l.supplier_order_id and d.counterparty_id=l.supplier_id linked,
     a.login author,k.login issued,(select count(*)::int from audit_log where entity='return_order' and entity_id=d.id) events
     from return_item i join return_order d on d.id=i.return_id join line l on l.id=i.line_id
     left join app_user a on a.id=d.author_id left join app_user k on k.id=i.issued_by
     where i.line_id=$1 order by d.created_at`,[l.id]);
   expect(docs).toHaveLength(2);
   for(const doc of docs)expect(doc).toMatchObject({status:'closed',kind:'supplier',source_return_id:null,qty:2,linked:true,events:3});
   expect(docs.map(x=>[x.author,x.issued])).toEqual([['manager','store'],['store','admin']]);
   console.log('WAVE-19',docs.map(x=>x.number).join(', '),'4 → 2 → 0');
 });
 if(errors.length){console.log('Browser errors',Array.from(new Set(errors)).slice(0,6));fails++}
 if(fails)throw Error('Failed checks: '+fails);
}finally{await browser.close();await db.end()}
