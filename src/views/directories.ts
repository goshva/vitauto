import { customerSections } from './customer-details';
import type { Details } from '../customer-details';
import { esc, layout } from './html.ts';
import { catalogs, type Directory, type Field } from '../directory-spec.ts';
import { icon } from './icons.ts';
import { productGrid } from './product-grid';

export interface Option {id:string; title:string; inn?:string}
interface Props {
  customer?:{names:string[];details:Details};
  contracts?:{id:string;counterparty_id:string;name:string;date:string|null;inactive:boolean}[];
  d:Directory; admin:boolean; edit?:string; changed:boolean; q:string; number:number; more:boolean;
  rows:Record<string,string>[]; options:Record<string,Option[]>;
  error:string; values:Record<string,string>; focus?:string; show?:string; gridOnly?:boolean; article?:string;
}

type FormProps=Pick<Props,'d'|'values'|'options'|'edit'|'error'|'customer'>;

function control(f:Field, p:FormProps) {
  const defaults:Record<string,string> = {stock_enabled:'true',divisible:'false',kind:'good'};
  const product=p.d.key==='nomenclature';
  const value = p.values[f.key] ?? (product ? defaults[f.key] : '') ?? '';
  const attr = `name="${f.key}" ${f.required ? 'required' : ''}`;
  if(p.d.key==='contracts' && f.key==='inactive') return `<input type="hidden" name="activity_present" value="1">
    <input type="checkbox" name="contract_active" value="1" ${value==='true'?'':'checked'}>`;
  if(product && f.key==='divisible') return `<input type="hidden" name="divisible_present" value="1">
    <input type="checkbox" name="divisible" value="true" aria-controls="product-packaging" ${value==='true'?'checked':''}>
    ${p.edit && value==='true'?'<small hidden>При сохранении данные упаковки будут удалены.</small>':''}`;
  if (f.ref || f.options) {
    const choices:Option[] = p.options[f.key] ?? Object.entries(f.options ?? {}).map(([id,title])=>({id,title}));
    return `<select ${attr}>${['stock_enabled','divisible'].includes(f.key)?'':`<option value="">${choices.length ? 'Выберите из списка' : 'Нет записей'}</option>`}
      ${p.edit && value && !choices.some(o=>o.id===value)?`<option value="${esc(value)}" selected>Текущее значение (недоступно)</option>`:''}
      ${choices.map(o=>`<option value="${esc(o.id)}" ${value===o.id?'selected':''}>${esc(o.title)}${o.inn?' · '+esc(o.inn):''}</option>`).join('')}</select>`;
  }
  const type = f.type==='date' || f.type==='email' ? f.type : 'text';
  const numeric = f.type==='integer' ? 'inputmode="numeric"' : f.type==='decimal' ? 'inputmode="decimal"' : '';
  const auto=product && ['code','full_name'].includes(f.key)?'placeholder="Автоматически, если пусто"':'';
  return `<input type="${type}" ${numeric} ${attr} ${auto} value="${esc(value)}" maxlength="${['full_name','applicability_fact'].includes(f.key)?2000:255}">`;
}

export function createForm(p:FormProps) {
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
      <div class="dir-fields ${d.key==='nomenclature'?'part-fields':''}">${d.fields.map(f=>{
        const group=d.key==='nomenclature'?({name:'Данные товара',article:'Артикулы и аналоги',unit_id:'Склад',affiliation:'Применяемость'} as Record<string,string>)[f.key]:'';
        if(d.key==='nomenclature' && f.key.startsWith('package_')) {
          if(f.key!=='package_type_id') return '';
          return `<fieldset id="product-packaging" hidden disabled><legend>Упаковка</legend>
            <small style="grid-column:1/-1">Для сохранения укажите объём и единицу измерения упаковки. Тип упаковки можно оставить пустым.</small>
            ${d.fields.filter(field=>field.key.startsWith('package_')).map(field=>
              `<label>${field.label}${field.key==='package_type_id'?'':' *'}${control(field,p)}</label>`).join('')}
          </fieldset>`;
        }
        return `${group?'<h3>'+group+'</h3>':''}<label>${f.label}${f.required?' *':''}${control(f,p)}</label>`;
      }).join('')}</div>
      ${d.key==='customers'?customerSections(p.customer):''}
      <footer><button type="submit" class="primary" aria-label="Сохранить" title="Сохранить" disabled>${icon('save')}</button></footer>
    </form>
  </dialog>
  <script>
    (() => {
      const dialog = document.getElementById('directory-add');
      const form = dialog.querySelector('form');
      const save = form.querySelector('button[type=submit]');
      const autoName = form.elements.namedItem('divisible') && form.elements.namedItem('full_name');
      function buildName() {
        return ['name','additional_name','article','additional_article','package_type_id','package_quantity','package_unit_id']
          .map(key=>{
            const field=form.elements.namedItem(key);
            if(field.disabled || !field.value) return '';
            return (field.tagName==='SELECT' ? field.selectedOptions[0].textContent : field.value).trim();
          }).filter(Boolean).join(' ');
      }
      let generated = autoName && (!autoName.value || autoName.value===buildName());
      if(autoName) autoName.addEventListener('input',()=>{generated=!autoName.value;});
      function packaging() {
        const flag = form.elements.namedItem('divisible');
        if (!flag) return;
        const stock = form.elements.namedItem('stock_enabled').value==='true';
        flag.closest('label').hidden=!stock;
        flag.disabled=!stock;
        const warning=flag.closest('label').querySelector('small');
        if(warning) warning.hidden=!stock || flag.checked;
        const enabled = stock && flag.checked;
        const block = form.querySelector('#product-packaging');
        const opening = enabled && block.hidden;
        block.hidden=block.disabled=!enabled;
        if(opening && dialog.open) block.scrollIntoView({block:'nearest'});
        for (const key of ['package_type_id','package_quantity','package_unit_id']) {
          const input=form.elements.namedItem(key);
          input.disabled=!enabled;
          input.required=enabled && key!=='package_type_id';
        }
      }
      function updateSave(event) {
        packaging();
        if(autoName && generated && event?.target!==autoName && !form.elements.divisible.disabled) autoName.value=buildName();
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
  const customerTab = d && d!=='billing' && d.key==='contracts';
  const links = (admin || d ? catalogs : []).filter(item=>item.key!=='contracts' && (admin || !item.admin)).map(item=>
    `<a href="/directories?kind=${item.key}" ${d===item || (customerTab && item.key==='customers')?'aria-current="page"':''}>${item.key==='customers'?'Заказчики и договоры':item.title}</a>`).join('');
  const payments=admin || d ? `<a href="/directories?kind=billing" ${d==='billing'?'aria-current="page"':''}>Счета и оплата</a>`:'';
  return `<nav class="dir-links" aria-label="Справочники">${links}${payments}${admin || !d ?
    `<a href="/mechanic-services" ${!d?'aria-current="page"':''}>Услуги механика</a>`:''}</nav>`;
}

export function directoryPage(p:Props) {
  const {d,admin,rows,q,number,more} = p;
  const href = (page:number) => '/directories?'+esc(new URLSearchParams({kind:d.key,q,page:String(page),...(p.article?{article:p.article}:{}),...(p.show && p.show!=='all'?{show:p.show}:{})}).toString());
  const party = d.key==='customers' || d.key==='suppliers';
  const controlsFor = (r:Record<string,string>) => {
    const action = party && r.enabled ? `<a href="/directories?kind=${d.key==='customers'?'contracts':'supplier-contracts'}&amp;party=${r.id}">+ Договор</a>` : '';
    const url='/directories?kind='+d.key+'&amp;edit='+r.id;
    const label=r.enabled?'Деактивировать':'Активировать';
    return admin?`<td>${r.enabled?'Активна':'Неактивна'}</td>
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

  };
  if (d.key==='nomenclature') {
    const grid=productGrid(p,controlsFor,href,directoryLinks(admin,d));
    return p.gridOnly?grid:layout({active:'directories',title:d.title,testId:'page-directories',body:grid+createForm(p)});
  }
  const customers = d.key==='customers';
  const shown=d.fields;
  const table = rows.map(r => {
    const cells = shown.map(f => {
      const value = r[f.key] ?? '';
      const content = esc(f.options?.[value] ?? value) || '—';
      if(customers && f.key==='name') {
        const links = p.contracts?.filter(c=>c.counterparty_id===r.id).map(c=>{
          const title=[c.name,c.date && 'от '+c.date,c.inactive && 'Неактивен'].filter(Boolean).join(' · ');
          return `<div><a href="/directories?kind=contracts&amp;${admin?'edit':'focus'}=${esc(c.id)}">${esc(title)}</a></div>`;
        }).join('');
        return `<td>${content}</td><td class="customer-contracts">${links || '—'}</td>`;
      }
      return '<td>'+(d.key==='fleet' && f.key==='name' ? `<a href="/fleet/${r.id}">${content}</a>` : content)+'</td>';
    }).join('');
    return `<tr id="dir-${esc(r.id)}" ${r.id===p.focus?'class="dir-added"':''}>${cells}${controlsFor(r)}</tr>`;
  }).join('');
  return layout({active:'directories',title:'Справочники',testId:'page-directories',body:`
    <section class="dir">
      ${directoryLinks(admin,d)}
      <div class="dir-tools">
        <h2>${customers?'Заказчики и договоры':d.title}</h2>
        ${customers?'<a href="/directories?kind=contracts">Все договоры</a>':''}
        ${d.key==='contracts'?'<a href="/directories?kind=customers">К заказчикам</a>':''}
        ${d.key==='fleet'?'<a href="/fleet">Автопарк и ТО</a>':''}

        ${d.key==='contracts'?'<a href="/ui/lines/paste-form">Новый заказ</a>':''}
        <form method="get" action="/directories">
          <input type="hidden" name="kind" value="${d.key}">
          <input type="search" name="q" value="${esc(q)}" placeholder="${customers?'Заказчик, ИНН или договор':'Поиск по справочнику'}" aria-label="Поиск по справочнику" maxlength="120">
          <button>Найти</button>${q?`<a href="/directories?kind=${d.key}">Сбросить</a>`:''}
        </form>
        <button data-testid="directory-add" class="primary" onclick="${p.edit?"location.href='/directories?kind="+d.key+"'":"document.getElementById('directory-add').showModal()"}">+ Добавить ${d.singular}</button>
      </div>
      ${p.focus && rows[0]?.id===p.focus?`<p role="status">${p.changed?'Изменения сохранены':'Запись добавлена'}</p>`:''}
      ${rows.length?`<div class="dir-scroll"><table><thead><tr>${shown.map(f=>'<th>'+f.label+'</th>'+(customers && f.key==='name'?'<th>Договоры</th>':'')).join('')}${admin?'<th>Статус</th>':''}${admin||party?'<th>Действия</th>':''}</tr></thead>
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
