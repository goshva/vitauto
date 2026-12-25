import { Hono } from 'hono';
import { createHash } from 'node:crypto';
import { roleOf } from './auth';
import { pool } from './db';
import { esc, layout } from './views/html';
import { columns, readProducts, SheetError, template } from './product-sheet';
import { planProducts, saveProducts, type Plan } from './product-import';

export const productUpload=new Hono();
const path='/directories/import-products';
productUpload.use(path,async(c,next)=>{
  if(roleOf(c)!=='admin') return c.text('Загрузка доступна администратору.',403);
  c.header('Cache-Control','no-store');
  await next();
});
productUpload.get(path,c=>{
  if(c.req.query('template')) return c.body(template(),200,{
    'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition':'attachment; filename="nomenclature.xlsx"'});
  return c.html(layout({active:'directories',testId:'product-import',title:'Загрузка номенклатуры',body:`
    <section class="dir product-import">
      <div class="product-links"><a href="/directories?kind=nomenclature">← Номенклатура</a>
        <a href="?template=1">Скачать шаблон Excel</a></div>
      <section class="product-panel"><h2>Загрузка из Excel</h2>
        <p>Первый лист · 19 столбцов · до 10 000 позиций. Без нашего кода поиск идёт по артикулу и бренду.
        Для новых товаров код создаётся при сохранении.</p>
        <form id="product-upload" method="post" enctype="multipart/form-data">
          <input type="file" name="file" required accept=".xls,.xlsx" aria-label="Файл Excel">
          <button type="submit" class="primary">Проверить</button>
        </form>
        <small>1 — да, 0 — нет. Для продажи на развес нужны объём и единица упаковки. Тип тары можно пропустить.</small>
      </section>
      <div id="product-report" class="dir" aria-live="polite"></div>
      <script src="/static/product-upload.js" defer></script>
    </section>`}));
});

function report(plan:Plan,token:string,done:boolean){
  const errors=plan.filter(p=>p.issues.length).length;
  const updates=plan.filter(p=>p.id).length;
  const headers=['Строка','Действие','Полное наименование для печати',...Object.values(columns)];
  const rows=plan.map(p=>{
    const action=p.issues.join(' · ') || (p.id?'Обновление':'Создание')+' · '+(p.code||'автокод');
    const cells=[p.line,action,p.full,...Object.entries(p.values).map(([k,v])=>
      ['stock_enabled','divisible'].includes(k)?v==='true'?'Да':v==='false'?'Нет':v:v)];
    return `<tr ${p.issues.length?'data-error':''}>${cells.map(x=>'<td>'+esc(x||'—')+'</td>').join('')}</tr>`;
  });
  const added=[...new Set(plan.flatMap(p=>Object.values(p.create)))];
  return `<section class="product-panel"><h2>${done?'Загрузка завершена':'Предпросмотр'} · ${plan.length}</h2>
    <div>Новых · ${plan.length-updates} &nbsp; Обновлений · ${updates} &nbsp; С ошибками · ${errors}</div>
    ${added.length?`<small>Новые значения справочников · ${esc(added.join(', '))}</small>`:''}
    ${done?'<a href="/directories?kind=nomenclature">Открыть номенклатуру</a>':errors?
    '<strong role="alert">Исправьте строки с ошибками и выберите файл заново. Данные не записаны.</strong>':
    `<small>Заполненные поля обновят существующие товары. При отключении «На развес» фасовка будет очищена.</small>
    <button class="primary" type="submit" form="product-upload" name="apply" value="${token}">Загрузить позиции</button>`}</section>
    <div class="dir-scroll"><table><thead><tr>${headers.map(h=>'<th>'+esc(h)+'</th>').join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>`;
}
productUpload.post(path,async c=>{
  const {file,apply}=await c.req.parseBody();
  if(!(file instanceof File)) return c.text('Выберите файл Excel.',400);
  const db=await pool.connect();
  try{
    const rows=await readProducts(file);
    await db.query('begin');
    if(apply) await db.query('lock table nomenclature,brand,unit,package_type in share row exclusive mode');
    const plan=await planProducts(db,rows);
    const token=createHash('sha256').update(JSON.stringify(plan)).digest('hex');
    if(apply && apply!==token) throw new SheetError('Данные изменились. Проверьте файл повторно.');
    if(apply) await saveProducts(c,db,plan);
    await db.query('commit');
    return c.html(report(plan,token,!!apply));
  }catch(e){
    await db.query('rollback');
    if(e instanceof SheetError) return c.text(e.message,400);
    if((e as {code?:string}).code==='23505') return c.text('Повтор кода. Проверьте файл заново.',409);
    throw e;
  }finally{db.release();}
});
