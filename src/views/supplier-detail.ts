import { esc, layout } from './html.ts';
import { SUPPLIER_ORDER_STATES, type SupplierOrderStatus } from '../domain/supplier-order-state.ts';
import { invoiceStatusTitle } from '../domain/invoice-state.ts';
import { checkAccess } from '../domain/access.ts';
import type { SupplierDetail } from '../supplier-order-detail.ts';

const value = (v:unknown) => esc(v == null || v === '' ? '—' : v);
const money = (v:string|number|null) => v == null ? '—' :
  Number(v).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
const status = (s:string) => SUPPLIER_ORDER_STATES[s as SupplierOrderStatus]?.title ?? s;
const field = (name:string,v:unknown) => `<div><dt>${name}</dt><dd>${value(v)}</dd></div>`;
const actions = {
  confirmed:['confirm','Подтвердить заказ','Поставщик принял заказ. Статус оплаты и остатки не изменятся.'],
  cancelled:['cancel','Отменить заказ','Все связанные строки получат статус «Новый». Отмена не аннулирует счета и не возвращает оплату. Вернуть заказ в работу этой кнопкой нельзя.'],
  received:['receive','Отметить получение','Связанные строки получат статус «На склад». Для движения остатков нужно провести поступление.'],
} as const;

export function supplierPage(data:SupplierDetail,role:string) {
  const {head:h,items,customers,bills,events} = data;
  const manage = !checkAccess(role,'purchase.create');
  const title = 'Заказ поставщику '+(h.number ?? 'без номера');
  const sum = items.length && items.every(i=>i.amount!=null)
    ? items.reduce((a,i)=>a+Math.round(Number(i.amount)*100),0)/100 : null;
  const paid = bills.filter(b=>b.kind==='incoming' && b.status==='paid');
  const buttons = manage ? SUPPLIER_ORDER_STATES[h.status].next.map(to=>{
    if (to==='new') return '';
    const [path,text,effect] = actions[to];
    return `<button type="button" class="${path==='cancel'?'po-cancel':''}" data-po-action="${path}"
      data-effect="${esc(effect)}">${text}</button>`;
  }).join('') : '';
  const lines = items.map(i=>`<tr><td>${value(i.article)}</td><td>${value(i.name)}</td>
    <td class="po-num">${i.quantity==null?'—':Number(i.quantity).toLocaleString('ru-RU')} ${value(i.unit)}</td>
    ${manage?`<td class="po-num">${money(i.cost_price)}</td><td class="po-num">${money(i.amount)}</td>`:''}
    <td>${i.days==null?'—':i.days+' дн.'}</td><td>${i.receipt ? value(i.receipt)+' · '+value(i.received ?? 'Черновик'):'—'}</td></tr>`).join('');
  const history = events.map(e=>{
    const change = e.action==='create' ? 'Заказ создан' : e.field==='status'
      ? status(e.old_value)+' → '+status(e.new_value) : 'Изменение заказа';
    return `<li><time>${value(e.at)}</time><span>${esc(change)}</span><b>${value(e.login)}</b></li>`;
  }).join('');
  const body = `<article class="po-card" data-order="${h.id}" data-version="${h.version}">
    <nav><a href="/documents/supplier-orders#doc-${h.id}">← Заказы поставщику</a>
      ${role==='admin'?`<a href="/documents/supplier-orders/${h.id}/print">Печатная форма</a>`:''}</nav>
    <section class="po-summary"><div class="po-top"><h1>${value(h.number)} <small>от ${value(h.date)}</small></h1>
      <span class="po-state">${esc(status(h.status))}</span></div>
      <div class="po-top"><strong>${value(h.supplier)}</strong><div class="po-actions">${buttons}</div></div>
      <div class="po-metrics">
        ${field('Ожидаемая поставка',h.due ?? 'Дата не указана')}
        ${field('Позиций',items.length)}
        ${manage ? field(h.total==null?'Сумма по позициям':'Сумма заказа',money(h.total ?? sum))+
          field('Оплачено по входящим счетам',bills.some(b=>b.kind==='incoming')
            ? money(paid.reduce((a,b)=>a+Math.round(Number(b.amount)*100),0)/100) : 'Нет счетов') : ''}
      </div>
      <p role="alert" hidden></p>
    </section>
    <section><h2>Детали</h2>${lines?`<div class="po-scroll"><table><thead><tr>
      <th>Артикул</th><th>Наименование</th><th class="po-num">Количество</th>
      ${manage?'<th class="po-num">Цена</th><th class="po-num">Сумма</th>':''}
      <th>Срок поставки</th><th>Поступление</th></tr></thead><tbody>${lines}</tbody>
      ${manage?`<tfoot><tr><td colspan="4">Итого по позициям</td><td class="po-num">${money(sum)}</td><td colspan="2"></td></tr></tfoot>`:''}
      </table></div>`:'Позиции отсутствуют.'}</section>
    <div class="po-pair"><section><h2>Реквизиты поставщика</h2>
      <dl>${field('Наименование',h.full_name||h.supplier)}${field('ИНН',h.inn)}${field('КПП',h.kpp)}
      ${field('Код',h.code)}${field('Договор',h.contract)}${field('Наша организация',h.organization)}</dl></section>
    <section><h2>Заказы клиентов</h2>${customers.map(c=>{
      const key=c.internal || c.client_number || c.number;
      return `<p><a href="/lines?view=sales&amp;tasks=all&amp;number=${encodeURIComponent(key)}">${value(c.number||key)}</a>
        · ${value(c.customer)}</p><small>Внутренний № ${value(c.internal)} · Номер клиента ${value(c.client_number)}</small>`;
    }).join('') || 'Связанных заказов нет.'}</section></div>
    ${manage?`<section><h2>Счета и оплата</h2>${bills.length?`<div class="po-scroll"><table>
      <thead><tr><th>Счёт</th><th>Дата</th><th>Вид</th><th>Состояние</th><th>Дата оплаты</th><th class="po-num">Сумма</th></tr></thead>
      <tbody>${bills.map(b=>`<tr><td><a href="/invoices#invoice-${b.id}">${value(b.number)}</a></td><td>${value(b.date)}</td>
        <td>${b.kind==='incoming'?'Входящий':'Исходящий'}</td><td>${esc(invoiceStatusTitle(b.status))}</td>
        <td>${value(b.paid)}</td><td class="po-num">${money(b.amount)}</td></tr>`).join('')}</tbody></table></div>`:
        'К заказу пока не привязаны счета.'}</section>`:''}
    <section><h2>История изменений</h2><ul>${history}
      ${events.some(e=>e.action==='create')?'':`<li><time>${value(h.created)}</time>Заказ создан</li>`}</ul></section>
    ${buttons?`<dialog class="modal" aria-labelledby="po-question"><h2 id="po-question"></h2><p></p>
      <div class="po-actions"><button type="button" autofocus data-back>Вернуться</button>
      <button type="button" class="modal-primary" data-apply>Подтвердить</button></div></dialog>
      <script src="/static/supplier-order.js" defer></script>`:''}
  </article>`;
  return layout({title,body,role,active:'documents',testId:'supplier-order-card'});
}
