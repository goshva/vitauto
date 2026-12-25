import {test,expect} from 'bun:test';
import {utils,write} from '@e965/xlsx';
import {seedRefs} from '../../db/seed';
import {request} from '../helpers/request';
import {pool} from '../../src/db';
import {columns} from '../../src/product-sheet';

test('19 столбцов, повторная загрузка, фасовка и дробное списание',async()=>{
  await seedRefs();
  const url='/directories/import-products';
  const suffix=crypto.randomUUID().slice(0,8);
  const article='T-'+suffix;
  const book=utils.book_new();
  const headings=Object.values(columns);
  headings[0]='Наименование полное ++++';
  headings[1]='Наименование основние';
  headings[3]='ариткул';
  headings[15]='Стран происхождения';
  const {rows:[cell]}=await pool.query('select code,id,warehouse_id from storage_cell where not inactive and not blocked and deleted_at is null limit 1');
  const data=['Масло206л','Масло','10w40',article,'второй','группа','001','','шт',1,1,'Бочка',206,'л',cell.code,'Россия','универсальная','Тест '+suffix,'ISF 3,8'];
  const sheet=utils.aoa_to_sheet([headings,data]);
  sheet.A2.f='CONCATENATE(B2,C2,D2,E2,L2,M2,N2)';
  utils.book_append_sheet(book,sheet);
  const file=new File([write(book,{type:'buffer',bookType:'xlsx'})],'nom.xlsx');
  const send=(apply='',role='admin')=>{
    const f=new FormData();f.append('file',file);if(apply)f.append('apply',apply);
    return request(url,{method:'POST',body:f},role);
  };
  expect((await send('','manager')).status).toBe(403);
  const preview=await (await send()).text();
  const token=preview.match(/name="apply" value="([^"]+)"/)?.[1];
  expect(token,preview).toBeTruthy();
  expect((await send('bad')).status).toBe(400);
  const res=await send(token);
  expect(res.status,await res.text()).toBe(200);
  expect(await (await send()).text()).toContain('Обновлений · 1');
  const {rows:[p]}=await pool.query('select * from nomenclature where article=$1',[article]);
  expect(p.code).toStartWith('N-');
  expect(p).toMatchObject({name:'Масло',additional_name:'10w40',divisible:true,stock_enabled:true,
    origin_country:'Россия',affiliation:'универсальная',applicability_fact:'ISF 3,8',source_full_name:data[0],
    storage_cell_id:cell.id,additional_article:'второй',cross_article:'группа',ext_code:'001',package_quantity:'206.000'});
  expect(p.full_name).toContain('Бочка 206 л');
  const move=(kind:string,quantity:string,packages:boolean)=>request('/stock/moves',{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify({kind,quantity,packages,
      nomenclatureId:p.id,warehouseId:cell.warehouse_id,cellId:cell.id})},'storekeeper');
  expect((await move('receipt','0.5',true)).status).toBe(400);
  expect((await move('receipt','1',true)).status).toBe(201);
  expect((await move('expense','15,5',false)).status).toBe(201);
  expect((await move('write_off','1',true)).status).toBe(409);
  expect(Number((await pool.query('select on_hand from stock_balance where nomenclature_id=$1',[p.id])).rows[0].on_hand)).toBe(190.5);
  expect(await (await request('/stock',{},'storekeeper')).text()).toContain('1 уп. = 206 л');
  expect(await (await request('/directories/part/'+p.id)).text()).toContain('ISF 3,8');
});
