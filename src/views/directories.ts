import { esc, layout } from './html.ts';
import { catalogs, type Directory, type Field } from '../directory-spec.ts';
import { icon } from './icons.ts';

export interface Option {id:string; title:string; inn?:string}
interface Props {
  d:Directory; admin:boolean; edit?:string; changed:boolean; q:string; number:number; more:boolean;
  rows:Record<string,string>[]; options:Record<string,Option[]>;
  error:string; values:Record<string,string>; focus?:string;
}

function control(f:Field, p:Props) {
  const value = p.values[f.key] ?? '';
  const attr = `name="${f.key}" ${f.required ? 'required' : ''}`;
  if (f.ref || f.options) {
    const choices:Option[] = p.options[f.key] ?? Object.entries(f.options ?? {}).map(([id,title])=>({id,title}));
    return `<select ${attr}><option value="">${choices.length ? 'Выберите из списка' : 'Нет записей'}</option>
      ${p.edit && value && !choices.some(o=>o.id===value)?`<option value="${esc(value)}" selected>Текущее значение (недоступно)</option>`:''}
      ${choices.map(o=>`<option value="${esc(o.id)}" ${value===o.id?'selected':''}>${esc(o.title)}${o.inn?' · '+esc(o.inn):''}</option>`).join('')}</select>`;
  }
  const type = f.type==='date' || f.type==='email' ? f.type : 'text';
  const numeric = f.type==='integer' ? 'inputmode="numeric"' : f.type==='decimal' ? 'inputmode="decimal"' : '';
  return `<input type="${type}" ${numeric} ${attr} value="${esc(value)}" maxlength="255">`;
}

function createForm(p:Props) {
  const {d,values,error,edit} = p;
  return `<dialog ${edit?`onclose="location.href='/directories?kind=${d.key}'"`:''} id="directory-add" closedby="any" class="modal" aria-labelledby="directory-title">
    <form method="post" action="/directories?kind=${d.key}${edit?'&amp;edit='+edit:''}" data-testid="directory-form">
      ${edit?`<input type="hidden" name="version" value="${esc(String(values.version))}">`:''}
      <header><h2 id="directory-title">${edit?'Редактировать':'Добавить'} ${d.singular}</h2>
      <button type="button" aria-label="Закрыть" onclick="this.closest('dialog').close()">×</button></header>
      ${error?`<p role="alert">${esc(error)}</p>`:''}
      ${edit?`<p class="hint">Изменения будут видны в связанных карточках и попадут в журнал.
        ${d.key==='zones'?'По коду зоны система назначает перемещения. Смена кода может остановить выдачу заданий.':''}
        ${d.key==='employees'?'Роль в справочнике не меняет права учётной записи.':''}</p>`:''}
      ${!edit && values.counterparty_id && !error ? '<p class="hint">Контрагент выбран. Проверьте реквизиты договора.</p>' : ''}
      <div class="dir-fields">${d.fields.map(f=>`<label>${f.label}${f.required?' *':''}${control(f,p)}</label>`).join('')}</div>
      <footer><button type="submit" class="primary" aria-label="Сохранить" title="Сохранить" disabled>${icon('save')}</button></footer>
    </form>
  </dialog>
  <script>
    (() => {
      const dialog = document.getElementById('directory-add');
      const form = dialog.querySelector('form');
      const save = form.querySelector('button[type=submit]');
      function updateSave() {
        save.disabled = !form.matches(':valid') ||
          Array.from(form.querySelectorAll('[required]')).some(field => !field.value.trim());
      }
      form.addEventListener('input', updateSave);
      form.addEventListener('change', updateSave);
      updateSave();
      if (!('closedBy' in dialog)) {
        dialog.addEventListener('click', event => {
          if (event.target !== dialog) return;
          const rect = dialog.getBoundingClientRect();
          if (event.clientX < rect.left || event.clientX > rect.right ||
              event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
        });
      }
    })();
  </script>${edit || error || values.counterparty_id ? '<script>document.getElementById("directory-add").showModal()</script>':''}`;
}

export function directoryLinks(admin:boolean,d?:Directory|'billing') {
  const links = (admin || d ? catalogs : []).filter(item=>admin || !item.admin).map(item=>
    `<a href="/directories?kind=${item.key}" ${d===item?'aria-current="page"':''}>${item.title}</a>`).join('');
  const payments=admin || d ? `<a href="/directories?kind=billing" ${d==='billing'?'aria-current="page"':''}>Счета и оплата</a>`:'';
  return `<nav class="dir-links" aria-label="Справочники">${links}${payments}${admin || !d ?
    `<a href="/mechanic-services" ${!d?'aria-current="page"':''}>Услуги механика</a>`:''}</nav>`;
}

export function directoryPage(p:Props) {
  const {d,admin,rows,q,number,more} = p;
  const href = (page:number) => '/directories?'+esc(new URLSearchParams({kind:d.key,q,page:String(page)}).toString());
  const party = d.key==='customers' || d.key==='suppliers';

  const table = rows.map(r => {
    const cells = d.fields.map(f => {
      const value = r[f.key] ?? '';
      const content = esc(f.options?.[value] ?? value) || '—';
      return '<td>'+(d.key==='fleet' && f.key==='name' ? `<a href="/fleet/${r.id}">${content}</a>` : content)+'</td>';
    }).join('');
    const action = party && r.enabled ? `<a href="/directories?kind=${d.key==='customers'?'contracts':'supplier-contracts'}&amp;party=${r.id}">+ Договор</a>` : '';
    const url='/directories?kind='+d.key+'&amp;edit='+r.id;
    const label=r.enabled?'Деактивировать':'Активировать';
    const controls=admin?`<td>${r.enabled?'Активна':'Неактивна'}</td>
      <td><div class="dir-controls">${action}<a href="${url}">Редактировать</a>
      <button type="button" onclick="this.nextElementSibling.showModal()">${label}</button>
      <dialog class="modal"><form method="post" action="${url}">
        <h2>${label} запись «${esc(r[d.fields[0]!.key]||'—')}»?</h2>
        <p>Запись ${r.enabled?'исчезнет из списков выбора':'снова появится в списках выбора'}. Существующие связи сохранятся.</p>
        ${party?'<p>Статус общий для всех ролей этого контрагента.</p>':''}
        <input type="hidden" name="version" value="${r.version}">
        <input type="hidden" name="enabled" value="${!r.enabled}">
        <footer><button type="button" onclick="this.closest('dialog').close()">Отмена</button>
        <button class="primary">${label}</button></footer>
      </form></dialog></div></td>`:party?`<td>${action}</td>`:'';

    return `<tr id="dir-${esc(r.id)}" ${r.id===p.focus?'class="dir-added"':''}>${cells}${controls}</tr>`;
  }).join('');
  return layout({active:'directories',title:'Справочники',testId:'page-directories',body:`
    <section class="dir">
      ${directoryLinks(admin,d)}
      <div class="dir-tools">
        <h2>${d.title}</h2>
        ${d.key==='fleet'?'<a href="/fleet">Автопарк и ТО</a>':''}

        ${d.key==='contracts'?'<a href="/ui/lines/paste-form">Новый заказ</a>':''}
        <form method="get" action="/directories">
          <input type="hidden" name="kind" value="${d.key}">
          <input type="search" name="q" value="${esc(q)}" placeholder="Поиск по справочнику" aria-label="Поиск по справочнику" maxlength="120">
          <button>Найти</button>${q?`<a href="/directories?kind=${d.key}">Сбросить</a>`:''}
        </form>
        <button data-testid="directory-add" class="primary" onclick="${p.edit?"location.href='/directories?kind="+d.key+"'":"document.getElementById('directory-add').showModal()"}">+ Добавить ${d.singular}</button>
      </div>
      ${p.focus && rows[0]?.id===p.focus?`<p role="status">${p.changed?'Изменения сохранены':'Запись добавлена'}</p>`:''}
      ${rows.length?`<div class="dir-scroll"><table><thead><tr>${d.fields.map(f=>'<th>'+f.label+'</th>').join('')}${admin?'<th>Статус</th>':''}${admin||party?'<th>Действия</th>':''}</tr></thead>
        <tbody>${table}</tbody></table></div>`:'<p class="hint">'+(q?'По вашему запросу ничего не найдено.':'Записей нет.')+'</p>'}
      ${more || number>1?`<div class="dir-pages">${number>1?`<a href="${href(number-1)}">← Назад</a>`:''}
        Страница ${number} ${more?`<a href="${href(number+1)}">Далее →</a>`:''}</div>`:''}
      ${createForm(p)}
      ${d.key==='fleet' && !p.edit ? '<script>if(location.hash==="#add") document.getElementById("directory-add").showModal()</script>' : ''}
      ${d.key==='fleet' && p.focus && !p.changed ? `<script>
        const addedCar = new URLSearchParams(location.search).get('added');
        if (addedCar && 'BroadcastChannel' in window) {
          const channel = new BroadcastChannel('vitauto-fleet-added');
          channel.postMessage(addedCar);
          channel.close();
        }
      </script>` : ''}
    </section>`});
}
