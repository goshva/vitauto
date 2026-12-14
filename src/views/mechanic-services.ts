import { directoryLinks } from './directories.ts';
import { esc, icon, layout } from './html.ts';

type Service={id:string;name:string;norm_hours:string;version:number;active:boolean;customer_price:string;hourly_rate:string;cost:string};
type Plan={id:string;day:string;service_name:string;norm_hours:string;part:string;full_name:string;customer_price:string;cost:string};
type Pending={line_id:string;service_id:string;name:string;version:number;norm_hours:string;part:string;customer_price:string;cost:string};
type Page={pending:Pending[];admin:boolean;catalog:Service[];plans:Plan[];parts:{id:string;label:string}[];q:string;line?:string|undefined;today:string};
const money=(value:string)=>Number(value).toLocaleString('ru-RU',{minimumFractionDigits:2})+' ₽';
const hours=(value:string)=>Number(value).toLocaleString('ru-RU')+' н·ч';

function editor(catalog:Service[]) {
  return `<section>
    <div class="ms-head"><h2>Виды услуг</h2><button class="primary" id="ms-new">Добавить услугу</button></div>
    <p>Активные услуги доступны механику. Изменения применяются к новым работам.</p>
    <input id="ms-filter" type="search" placeholder="Поиск по названию" aria-label="Поиск по названию">
    <div class="ms-table"><table><thead><tr><th>Название</th><th>Нормо-часы</th><th>Ставка за час</th>
      <th>Себестоимость</th><th>Цена для заказчика</th><th>Доступность</th><th></th></tr></thead>
      <tbody id="ms-rows">${catalog.map(s=>`<tr><td>${esc(s.name)}</td><td>${hours(s.norm_hours)}</td>
        <td>${money(s.hourly_rate)}</td><td>${money(s.cost)}</td><td>${money(s.customer_price)}</td>
        <td><span class="${s.active?'ms-active':''}">${s.active?'Активна':'Отключена'}</span></td>
        <td><button data-edit="${s.id}" data-version="${s.version}" data-price="${s.customer_price}"
          data-rate="${s.hourly_rate}" data-hours="${s.norm_hours}" data-active="${s.active}">Изменить</button></td></tr>`).join('')}</tbody>
    </table></div><p id="ms-empty" ${catalog.length?'hidden':''}>Услуги не найдены.</p></section>
    <dialog id="ms-dialog"><form id="ms-edit">
      <h2>Новая услуга</h2>
      <label>Название<input name="name" required maxlength="150"></label>
      <label>Цена для заказчика за работу, ₽<input name="price" type="number" min="0" max="9999999999.99" step="0.01" required></label>
      <label>Нормо-часы<input name="hours" type="number" min="0.01" max="99999.99" step="0.01" required></label>
      <label>Внутренняя ставка за час, ₽<input name="rate" type="number" min="0" max="9999999999.99" step="0.01" required></label>
      <strong>Себестоимость · <output>—</output></strong>
      <label><input name="active" type="checkbox"> Доступна механику</label>
      <div role="alert"></div>
      <div class="ms-head"><button type="button" id="ms-close">Отмена</button><button class="primary" aria-label="Сохранить">${icon('save')}</button></div>
    </form></dialog>`;
}

function planner({catalog,parts,line,q,today}:Page) {
  return `<section><h2>Запланировать работу</h2>
    <p>Для планирования доступны поступившие и зарезервированные детали до отгрузки.</p>
    ${line?'<a href="/mechanic-services">Выбрать другую деталь</a>':`
    <form class="ms-search"><input type="search" name="q" value="${esc(q)}" placeholder="Заказ, госномер, деталь или артикул"
      aria-label="Поиск детали"><button>Найти</button>${q?'<a href="/mechanic-services">Сбросить</a>':''}</form>`}
    ${parts.length>60?'<p>Показаны первые 60 деталей. Уточните поиск.</p>':''}
    ${!parts.length?'<p>Нет доступных деталей. Проверьте поступление или резерв.</p>':!catalog.length?
      '<p>Нет активных услуг. Обратитесь к администратору.</p>':`
    <form id="ms-plan">
      <label>Деталь<select name="line" required>${parts.length===1?'':'<option value="">Выберите строку заказа</option>'}
        ${parts.slice(0,60).map(p=>`<option value="${p.id}">${esc(p.label)}</option>`).join('')}</select></label>
      <label>Вид услуги<input id="ms-find" type="search" placeholder="Поиск по названию" autocomplete="off"></label>
      <select name="service" required aria-label="Выберите услугу"><option value="">Выберите услугу</option>
        ${catalog.map(s=>`<option value="${s.id}" data-version="${s.version}" data-hours="${s.norm_hours}">${esc(s.name)} · ${hours(s.norm_hours)}</option>`).join('')}</select>
      <div class="ms-head"><label>Дата работы<input name="date" type="date" required min="${today}" value="${today}"></label>
      <strong><output aria-live="polite"></output></strong><button class="primary">Запланировать</button></div>
      <div role="alert"></div>
    </form>`}</section>`;
}

function queue({pending,admin,today}:Page) {
  if (!pending.length) return '';
  return `<section class="ms-queue"><h2>Требуют планирования · ${pending.length}</h2>
    <p>Поступившие и зарезервированные детали с назначенными услугами</p>
    ${pending.map(t=>`<article><div><strong>${esc(t.name)} · ${hours(t.norm_hours)}</strong>
      <div>${esc(t.part)}</div></div>
      ${admin?`<span>Цена ${money(t.customer_price)} · Себестоимость ${money(t.cost)}</span>`:
        `<form data-line="${t.line_id}" data-service="${t.service_id}" data-version="${t.version}">
        <input aria-label="Дата работы" required type="date" name="date" min="${today}" value="${today}">
        <button class="primary">Запланировать</button><div role="alert"></div></form>`}
    </article>`).join('')}</section>`;
}

export function servicePage(page:Page) {
  const {admin,plans}=page;
  const rows=plans.map(p=>`<tr><td>${esc(p.day)}</td><td>${esc(p.part)}</td><td>${esc(p.service_name)}</td>
    <td>${hours(p.norm_hours)}</td>${admin?`<td>${esc(p.full_name)}</td><td>${money(p.cost)}</td><td>${money(p.customer_price)}</td>`
    :`<td><button data-cancel="${p.id}">Снять с плана</button></td>`}</tr>`).join('');
  return layout({title:'Услуги механика',testId:'mechanic-services',active:'directories',role:admin?'admin':'mechanic',
    body:`${directoryLinks(admin)}<div class="ms-page">${admin?editor(page.catalog)+queue(page):queue(page)+planner(page)}
      <section><h2>${admin?'План работ':'Мои работы'} · ${plans.length}</h2>
        ${rows?`<div class="ms-table"><table><thead><tr><th>Дата</th><th>Заказ и деталь</th><th>Услуга</th><th>Нормо-часы</th>
          ${admin?'<th>Механик</th><th>Себестоимость</th><th>Цена для заказчика</th>':'<th></th>'}</tr></thead>
          <tbody>${rows}</tbody></table></div>`:'<p>Пока нет запланированных работ.</p>'}<div role="alert"></div>
      </section></div><script src="/static/mechanic-services.js" defer></script>`});
}
