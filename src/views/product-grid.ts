import {esc} from './html';
import {icon} from './icons';
import {byKey} from '../directory-spec';

type Row=Record<string,string>;
interface Grid {
  admin:boolean; rows:Row[]; q:string; number:number; more:boolean;
  focus?:string; edit?:string; show?:string; changed:boolean; article?:string;
}
const specs=byKey('nomenclature')!.fields;
const order=[
  ['product','Номенклатура',['full_name','additional_name']],
  ['article','Артикулы и коды',['article','additional_article','cross_article','ext_code','code']],
  ['stock','Учёт',['unit_id','stock_enabled','divisible']],
  ['pack','Упаковка',['package_type_id','package_quantity','package_unit_id']],
  ['usage','Хранение и применяемость',['storage_cell_id','origin_country','affiliation','brand_id','applicability_fact']],
  ['extra','Дополнительные данные',['manufacturer_article','analog_code','kind','base_unit']],
] as const;
const groups=order.map(([id,title,keys])=>[id,title,keys.map(key=>{
  if(key==='base_unit') return [key,'Единица учёта'] as const;
  if(key==='stock_enabled') return [key,'Склад'] as const;
  if(key==='code') return [key,'Наш код'] as const;
  const field=specs.find(f=>f.key===key)!;
  return [key,field.label] as const;
})] as const);

function cell(r:Row,key:string){
  if(r.stock_enabled!=='true' && (key==='divisible'||key.startsWith('package_'))) return '';
  if(key.startsWith('package_') && r.divisible!=='true') return '';
  if(key==='stock_enabled'||key==='divisible') return `<input type="checkbox" disabled ${r[key]==='true'?'checked':''}
    aria-label="${key==='divisible'?'На развес':'Склад'} · ${esc(r.article || r.name)}">`;
  if(key==='full_name'){
    const title=esc(r.full_name || r.name);
    return r.enabled && r.kind==='good' ?
      `<a class="part-open" href="/directories/part/${esc(r.id)}" title="${title} · Карточка и аналоги">${title}</a>` : `<span>${title}</span>`;
  }
  const raw=key==='base_unit'?r.package_unit_id||r.unit_id||'':r[key]??'';
  const value=key==='package_quantity' && raw ? Number(raw).toLocaleString('ru-RU')
    : specs.find(f=>f.key===key)?.options?.[raw] ?? raw;
  return value?`<span title="${esc(value)}">${esc(value)}</span>`:'<span class="part-empty">—</span>';
}

export function productGrid(p:Grid,controls:(r:Row)=>string,href:(page:number)=>string,links:string){
  const {admin,rows,q,number,more,article=''}=p;
  const show=p.show||'all';
  const url='/directories?kind=nomenclature';
  const tabs=[['all','Все'],['stock','Складской учёт'],['bulk','На развес']].map(([key,title])=>
    `<a href="${url}&amp;show=${key}&amp;q=${encodeURIComponent(q)}&amp;article=${encodeURIComponent(article)}" ${show===key?'aria-current="page"':''}>${title}</a>`).join('');
  const headers=groups.map(([id,title,fields])=>`<th scope="colgroup" class="c-group pg-${id}" colspan="${fields.length}">${title}</th>`).join('');
  const cols=groups.map(([id,,fields])=>fields.map(([,label])=>`<th scope="col" class="c-col pg-${id}">${label}</th>`).join('')).join('');
  const body=rows.map(r=>`<tr id="dir-${esc(r.id)}" class="${r.id===p.focus?'dir-added':''} ${r.enabled?'':'part-inactive'}">
    ${groups.map(([id,,fields])=>fields.map(([key])=>`<td class="pg-${id}" data-field="${key}">${cell(r,key)}</td>`).join('')).join('')}
    ${controls(r)}</tr>`).join('');
  return `<section class="part-list">
    <div class="sheet-toolbar part-bar">
      <details><summary>Справочники ▾</summary>${links}</details>
      <nav aria-label="Отбор номенклатуры">${tabs}</nav>
      <form method="get" role="search">
        <input type="hidden" name="kind" value="nomenclature"><input type="hidden" name="show" value="${show}">
        <input type="search" name="q" value="${esc(q)}" placeholder="Наименование или код" aria-label="Поиск по наименованию или коду" maxlength="120">
        <input type="search" name="article" value="${esc(article)}" placeholder="Артикул" aria-label="Поиск по артикулу" maxlength="120">
        <button>Найти</button><a href="${url}&amp;show=${show}" ${q||article?'':'hidden'}>Сбросить</a>
      </form>
    </div>
    ${p.focus && rows[0]?.id===p.focus?`<p role="status">${p.changed?'Изменения сохранены':'Запись добавлена'}</p>`:''}
    <section class="sheet-card part-sheet">
      <div class="part-heading">
        <strong aria-live="polite">Позиций · ${esc(rows[0]?.total??0)}</strong>
        <button data-testid="directory-add" class="primary" onclick="${p.edit?"location.href='/directories?kind=nomenclature'":"document.getElementById('directory-add').showModal()"}">+ Добавить позицию</button>
        ${admin?`<a href="/directories/import-products" class="part-upload">${icon('upload')} Загрузить из Excel</a>`:''}
        <details class="part-columns"><summary title="Настроить столбцы" aria-label="Настроить столбцы">${icon('columns')}</summary>
          <div>${groups.slice(1).map(([id,title])=>`<label><input type="checkbox" data-group="${id}" checked> ${title}</label>`).join('')}</div>
        </details>
      </div>
      ${rows.length?`<div class="grid-scroll part-scroll" tabindex="0" role="region" aria-label="Номенклатура">
        <table class="canon-lines" aria-label="Номенклатура"><thead>
        <tr>${headers}${admin?'<th class="c-col" rowspan="2" scope="col">Статус</th><th class="c-col pg-actions" rowspan="2" scope="col">Действия</th>':''}</tr>
        <tr>${cols}</tr>
        </thead><tbody>${body}</tbody></table></div>`:
        `<p class="hint">По вашему запросу ничего не найдено. <a href="${url}">Показать все</a></p>`}
      ${more||number>1?`<div class="dir-pages">${number>1?`<a href="${href(number-1)}">← Назад</a>`:''}
        Страница ${number} ${more?`<a href="${href(number+1)}">Далее →</a>`:''}</div>`:''}
    </section>
  </section><script src="/static/product-grid.js?v=search-2" defer></script>`;
}
