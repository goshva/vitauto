import { documentPrintLink } from './documents.ts';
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
  cancelled:['cancel','Отменить заказ','Строки отмены на M16 сохранят свой этап. Остальные связанные строки получат статус «Новый». Отмена не аннулирует счета и не возвращает оплату. Вернуть заказ в работу этой кнопкой нельзя.'],
  received:['receive','Отметить получение','Связанные строки получат статус «На склад». Для движения остатков нужно провести поступление.'],
} as const;

function billingPanel(data:SupplierDetail, sum:number|null, addInvoice:boolean) {
  const {head:h,bills,p1,m7,destinations} = data;
  const incoming = bills.filter(b=>b.kind==='incoming');
  const unpaid = incoming.filter(b=>b.status!=='paid');
  const drafts = incoming.some(b=>b.status==='draft');
  const active = h.status==='confirmed' && (p1>0 || m7>0);
  const canAdd = active && (p1>0 || !incoming.length);
  const full=!incoming.length && data.items.length>0 && data.items.every(i=>Number(i.quantity)>0);
  const estimate=data.items.some(i=>i.estimated);
  const demoPrices=data.items.some(i=>i.price_source?.includes('ЗП-ДЕМО-'));
  const defaultAmount=incoming.length ? '' : full ? sum ?? '' : h.total ?? '';
  const canPay = active && !p1 && !drafts;
  const stage = h.status==='cancelled' ? '' : p1 ? 'P1 · Обработка заказа' : m7 ? 'M7 · Контроль оплаты' : '';
  const next = destinations.join(', ');
  const hint = h.status==='new' ? 'Подтвердите заказ после согласования с поставщиком.'
    : !active ? '' : !incoming.length ? 'Зарегистрируйте входящий счёт поставщика.'
    : p1 || drafts ? 'Проверьте счета и передайте их на контроль оплаты.'
    : unpaid.length ? 'Подтверждайте только фактически оплаченные счета. Платёж в банк не отправляется.'
    : 'Оплата подтверждена. На следующий этап перейдут все связанные строки на M7 ('+m7+').';
  const today = new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'});
  return `<section id="billing"><div class="po-top"><h2>Счета и оплата</h2><strong>${esc(stage)}</strong>
    ${canPay && incoming.length && !unpaid.length?`<button type="button" data-billing="next" data-effect="Завершится контроль оплаты по строкам на M7 (${m7}). Далее · ${esc(next)}.">Следующий шаг → ${esc(next)}</button>`:''}
    </div>
    ${hint ? '<p>'+esc(hint)+'</p>' : ''}
    ${h.status==='new' ? '<a href="#order-head">К подтверждению заказа ↑</a>' : ''}
    ${bills.length?`<div class="po-scroll"><table>
      <thead><tr><th>Счёт</th><th>Дата</th><th>Вид</th><th>Оплатить до</th><th>Состояние</th><th>Дата оплаты</th>
        <th class="po-num">Сумма</th><th>Вложение</th><th>Действие</th></tr></thead>
      <tbody>${bills.map(b=>`<tr id="invoice-${b.id}"><td><a href="/invoices?number=${encodeURIComponent(b.number??'')}#invoice-${b.id}">${value(b.number)}</a></td><td>${value(b.date)}</td>
        <td>${b.kind==='incoming'?'Входящий':'Исходящий'}</td><td>${value(b.due)}</td>
        <td>${b.kind==='incoming' && b.status==='sent'?'На оплате':esc(invoiceStatusTitle(b.status))}</td>
        <td>${value(b.paid)}</td><td class="po-num">${money(b.amount)}</td>
        <td>${b.filename?`<a href="/documents/supplier-orders/${h.id}/invoices/${b.id}/file" download>${value(b.filename)}</a>`:'—'}</td>
        <td>${canPay && b.kind==='incoming' && b.status==='sent'?`<button type="button" data-billing="pay" class="primary" data-goal data-invoice="${b.id}"
          data-effect="Счёт № ${value(b.number)} от ${value(b.date)} на ${money(b.amount)} · ${value(h.supplier)}. Подтвердите факт оплаты. Денежный перевод не выполняется.">Подтвердить оплату</button>`:'—'}</td>
      </tr>`).join('')}</tbody></table></div>`:'<p>К заказу пока не привязаны счета.</p>'}
    ${canAdd?`<div class="bill-empty">
      ${!bills.length?'<p>Счёт поставщика ещё не зарегистрирован. Без него заказ останется на шаге P1.</p>':''}
      <button type="button" id="bill-add-open" class="primary" data-goal aria-haspopup="dialog" aria-controls="bill-add-dialog"
        title="Зарегистрировать входящий счёт поставщика по этому заказу. Счёт привяжется к заказу и заполнит себестоимость позиций без цены."
        aria-label="Добавить счёт">Добавить счёт</button>
    </div>`:''}
    ${canAdd?`<dialog class="bill-add-dialog" closedby="any" id="bill-add-dialog"${addInvoice?' data-auto-open':''} aria-labelledby="bill-add-title">
      <form class="bill-form" enctype="multipart/form-data">
        <header class="bill-dialog-header">
          <h3 id="bill-add-title">Добавить счёт</h3>
          <button type="button" class="bill-dialog-close" data-bill-close aria-label="Закрыть">×</button>
        </header>
        ${full?`<div class="bill-lines">
          <label><input type="checkbox" data-full-order checked> По всем позициям заказа · ${data.items.length}</label>
          <div data-price-list${demoPrices?' data-demo-prices':''}>
            ${demoPrices?'<p><strong>В расчёте есть цены из демозаказов.</strong> Замените их фактическими ценами поставщика перед сохранением.</p>':''}
            ${estimate?'<p>Сверьте предварительные цены со счётом поставщика. При сохранении счёта указанные цены заполнят пустые поля себестоимости в заказе.</p>':''}
            ${data.items.map(i=>`<div class="bill-line">
              <span>${value(i.article)} · ${value(i.name)}${i.estimated?`<small>${value(i.price_source ?? 'Нет цены. Введите её из счёта.')}</small>`:''}</span>
              <span>${Number(i.quantity).toLocaleString('ru-RU')} ${value(i.unit)} ×</span>
              <input type="number" step="0.01" min="0.01" required ${i.estimated?'':'readonly'}
                aria-label="Цена за единицу, ₽ · ${value(i.article)}" data-bill-item="${i.id}" data-version="${i.version}"
                data-qty="${i.quantity}" value="${i.cost_price ?? ''}" placeholder="Цена, ₽">
              <output>${money(i.amount)}</output>
            </div>`).join('')}
          </div>
        </div>`:''}
        <label>Номер счёта<input required name="number" maxlength="100" autocomplete="off"></label>
        <label>Дата счёта<input required type="date" name="date" value="${today}"></label>
        <label>Сумма, ₽<input required name="amount" type="number" step="0.01" min="0.01" value="${defaultAmount}" ${full?'readonly':''}></label>
        <label>Срок оплаты<input required name="due" type="date" min="${today}"></label>
        <label class="bill-file">PDF или фото до 5 МБ · необязательно<input name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp"></label>
        <div class="bill-dialog-actions">
          <button type="submit" aria-label="Сохранить счёт">Сохранить счёт</button>
        </div>
      </form>
    </dialog>`:''}
    ${active && incoming.length && (p1||drafts)?`<button data-billing="send" class="primary" data-goal data-effect="На контроль оплаты перейдут строки заказа на P1 (${p1}). Счета будут переданы на M7 без отметки об оплате.">Передать на оплату</button>`:''}
  </section>`;
}

export function supplierPage(data:SupplierDetail,role:string,addInvoice=false,fromLine?:string) {
  const {head:h,items,customers,bills,events} = data;
  const manage = !checkAccess(role,'purchase.create');
  const title = 'Заказ поставщику '+(h.number ?? 'без номера');
  const sum = items.length && items.every(i=>i.amount!=null)
    ? items.reduce((a,i)=>a+Math.round(Number(i.amount)*100),0)/100 : null;
  const incoming = bills.filter(b=>b.kind==='incoming');
  const paid = incoming.filter(b=>b.status==='paid');
  const paymentConfirmed = manage && h.status==='confirmed' && paid.length>0 && paid.length===incoming.length;
  const estimate=items.some(i=>i.estimated);
  const buttons = manage ? SUPPLIER_ORDER_STATES[h.status].next.map(to=>{
    if (to==='new' || (to==='received' && (data.p1 || data.m7))) return '';
    const [path,text,effect] = actions[to];
    return `<button type="button" class="${path==='cancel'?'po-cancel':''}" data-po-action="${path}"
      data-effect="${esc(effect)}">${text}</button>`;
  }).join('') : '';
  const lines = items.map(i=>`<tr><td>${value(i.article)}</td><td>${value(i.name)}</td>
    <td class="po-num">${i.quantity==null?'—':Number(i.quantity).toLocaleString('ru-RU')} ${value(i.unit)}</td>
    ${manage?`<td class="po-num">${money(i.cost_price)}${i.price_source?`<small class="price-source">${value(i.price_source)}</small>`:''}</td><td class="po-num">${money(i.amount)}</td>`:''}
    <td>${i.days==null?'—':i.days+' дн.'}</td><td>${i.receipt ? value(i.receipt)+' · '+value(i.received ?? 'Черновик'):'—'}</td></tr>`).join('');
  const history = events.filter(e=>manage || e.field!=='billing').map(e=>{
    const change = e.field==='billing' ? e.new_value : e.action==='create' ? 'Заказ создан' : e.field==='status'
      ? status(e.old_value)+' → '+status(e.new_value) : 'Изменение заказа';
    return `<li><time>${value(e.at)}</time><span>${esc(change)}</span><b>${value(e.login)}</b></li>`;
  }).join('');
  const body = `<article class="po-card" data-order="${h.id}" data-version="${h.version}">
    <nav>${fromLine ? `<a href="/line?card=${encodeURIComponent(fromLine)}">← Вернуться в карточку строки</a>` : manage?`<a href="/documents/supplier-orders#doc-${h.id}">← Заказы поставщику</a>`:'<a href="/lines?tasks=mine">← Мои задачи</a>'}
      ${documentPrintLink('supplier-orders',h.id,h.number)}</nav>
    <section id="order-head" class="po-summary"><div class="po-top"><h1>${value(h.number)} <small>от ${value(h.date)}</small></h1>
      <div class="po-states"><span class="po-state">${esc(status(h.status))}</span>
        ${paymentConfirmed?'<span class="po-state po-paid">Оплата подтверждена</span>':''}
      </div></div>
      <div class="po-top"><strong>${value(h.supplier)}</strong><div class="po-actions">${buttons}</div></div>
      <div class="po-metrics">
        ${field('Ожидаемая поставка',h.due ?? 'Дата не указана')}
        ${field('Позиций',items.length)}
        ${manage ? field(h.total==null?(estimate?'Предварительная сумма':'Сумма по позициям'):'Сумма заказа',money(h.total ?? sum))+
          field('Оплачено по входящим счетам',bills.some(b=>b.kind==='incoming')
            ? money(paid.reduce((a,b)=>a+Math.round(Number(b.amount)*100),0)/100) : 'Нет счетов') : ''}
      </div>
      <p role="alert" hidden></p>
    </section>
    <section><h2>Детали</h2>${lines?`<div class="po-scroll"><table><thead><tr>
      <th>Артикул</th><th>Наименование</th><th class="po-num">Количество</th>
      ${manage?'<th class="po-num">Цена</th><th class="po-num">Сумма</th>':''}
      <th>Срок поставки</th><th>Поступление</th></tr></thead><tbody>${lines}</tbody>
      ${manage?`<tfoot><tr><td colspan="4">${estimate?'Предварительно по позициям':'Итого по позициям'}</td><td class="po-num">${money(sum)}</td><td colspan="2"></td></tr></tfoot>`:''}
      </table></div>`:'Позиции отсутствуют.'}</section>
    <div class="po-pair"><section><h2>Реквизиты поставщика</h2>
      <dl>${field('Наименование',h.full_name||h.supplier)}${field('ИНН',h.inn)}${field('КПП',h.kpp)}
      ${field('Код',h.code)}${field('Договор',h.contract)}${field('Наша организация',h.organization)}</dl></section>
    <section><h2>Заказы клиентов</h2>${customers.map(c=>{
      const key=c.internal || c.client_number || c.number;
      return `<p><a href="/lines?view=sales&amp;tasks=all&amp;number=${encodeURIComponent(key)}">${value(c.number||key)}</a>
        · ${value(c.customer)}</p><small>Внутренний № ${value(c.internal)} · Номер клиента ${value(c.client_number)}</small>`;
    }).join('') || 'Связанных заказов нет.'}</section></div>
    ${manage?billingPanel(data,sum,addInvoice):''}
    <section><h2>История изменений</h2><ul>${history}
      ${events.some(e=>e.action==='create')?'':`<li><time>${value(h.created)}</time>Заказ создан</li>`}</ul></section>
    ${manage?`<dialog class="modal" aria-labelledby="po-question"><h2 id="po-question"></h2><p></p>
      <div class="po-actions"><button type="button" autofocus data-back>Вернуться</button>
      <button type="button" class="modal-primary" data-apply>Подтвердить</button></div></dialog>
      <script src="/static/supplier-order.js" defer></script>`:''}
  </article>`;
  return layout({title,body,role,active:'documents',testId:'supplier-order-card'});
}
