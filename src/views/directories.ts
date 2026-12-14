import { esc, layout } from './html.ts';
import { catalogs, type Directory, type Field } from '../directory-spec.ts';

export interface Option {id:string; title:string; inn?:string}
interface Props {
  d:Directory; admin:boolean; q:string; number:number; more:boolean;
  rows:Record<string,string>[]; options:Record<string,Option[]>;
  error:string; values:Record<string,string>; focus?:string;
}

function control(f:Field, p:Props) {
  const value = p.values[f.key] ?? '';
  const attr = `name="${f.key}" ${f.required ? 'required' : ''}`;
  if (f.ref || f.options) {
    const choices:Option[] = p.options[f.key] ?? Object.entries(f.options ?? {}).map(([id,title])=>({id,title}));
    return `<select ${attr}><option value="">${choices.length ? 'Выберите из списка' : 'Нет записей'}</option>
      ${choices.map(o=>`<option value="${esc(o.id)}" ${value===o.id?'selected':''}>${esc(o.title)}${o.inn?' · '+esc(o.inn):''}</option>`).join('')}</select>`;
  }
  const type = f.type==='date' || f.type==='email' ? f.type : 'text';
  const numeric = f.type==='integer' ? 'inputmode="numeric"' : f.type==='decimal' ? 'inputmode="decimal"' : '';
  return `<input type="${type}" ${numeric} ${attr} value="${esc(value)}" maxlength="255">`;
}

function createForm(p:Props) {
  const {d,values,error} = p;
  return `<dialog id="directory-add" class="modal" aria-labelledby="directory-title">
    <form method="post" action="/directories?kind=${d.key}" data-testid="directory-form">
      <header><h2 id="directory-title">Добавить ${d.singular}</h2>
      <button type="button" aria-label="Закрыть" onclick="this.closest('dialog').close()">×</button></header>
      ${error?`<p role="alert">${esc(error)}</p>`:''}
      ${values.counterparty_id && !error ? '<p class="hint">Контрагент выбран. Проверьте реквизиты договора.</p>' : ''}
      <div class="dir-fields">${d.fields.map(f=>`<label>${f.label}${f.required?' *':''}${control(f,p)}</label>`).join('')}</div>
      <footer><button type="button" onclick="this.closest('dialog').close()">Отмена</button>
      <button type="submit" class="primary">Сохранить</button></footer>
    </form>
  </dialog>${error || values.counterparty_id ? '<script>document.getElementById("directory-add").showModal()</script>':''}`;
}

export function directoryPage(p:Props) {
  const {d,admin,rows,q,number,more} = p;
  const href = (page:number) => '/directories?'+esc(new URLSearchParams({kind:d.key,q,page:String(page)}).toString());
  const party = d.key==='customers' || d.key==='suppliers';
  const links = catalogs.filter(item=>admin || !item.admin).map(item=>
    `<a href="/directories?kind=${item.key}" ${d===item?'aria-current="page"':''}>${item.title}</a>`).join('');
  const table = rows.map(r => {
    const cells = d.fields.map(f => {
      const value = r[f.key] ?? '';
      const content = esc(f.options?.[value] ?? value) || '—';
      return '<td>'+(d.key==='fleet' && f.key==='name' ? `<a href="/fleet/${r.id}">${content}</a>` : content)+'</td>';
    }).join('');
    const action = party ? `<td><a href="/directories?kind=${d.key==='customers'?'contracts':'supplier-contracts'}&amp;party=${r.id}">+ Договор</a></td>` : '';
    return `<tr ${r.id===p.focus?'class="dir-added"':''}>${cells}${action}</tr>`;
  }).join('');
  return layout({active:'directories',title:'Справочники',testId:'page-directories',body:`
    <section class="dir">
      <nav class="dir-links" aria-label="Справочники">${links}</nav>
      <div class="dir-tools">
        <h2>${d.title}</h2>
        ${d.key==='fleet'?'<a href="/fleet">Автопарк и ТО</a>':''}
        ${d.key==='services' && admin?'<a href="/mechanic-services">Услуги механика</a>':''}
        ${d.key==='contracts'?'<a href="/ui/lines/paste-form">Новый заказ</a>':''}
        <form method="get" action="/directories">
          <input type="hidden" name="kind" value="${d.key}">
          <input type="search" name="q" value="${esc(q)}" placeholder="Поиск по справочнику" aria-label="Поиск по справочнику" maxlength="120">
          <button>Найти</button>${q?`<a href="/directories?kind=${d.key}">Сбросить</a>`:''}
        </form>
        <button data-testid="directory-add" class="primary" onclick="document.getElementById('directory-add').showModal()">+ Добавить ${d.singular}</button>
      </div>
      ${p.focus && rows[0]?.id===p.focus?'<p role="status">Запись добавлена</p>':''}
      ${rows.length?`<div class="dir-scroll"><table><thead><tr>${d.fields.map(f=>'<th>'+f.label+'</th>').join('')}${party?'<th>Действия</th>':''}</tr></thead>
        <tbody>${table}</tbody></table></div>`:'<p class="hint">'+(q?'По вашему запросу ничего не найдено.':'Записей нет.')+'</p>'}
      ${more || number>1?`<div class="dir-pages">${number>1?`<a href="${href(number-1)}">← Назад</a>`:''}
        Страница ${number} ${more?`<a href="${href(number+1)}">Далее →</a>`:''}</div>`:''}
      ${createForm(p)}
    </section>`});
}
