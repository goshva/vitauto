import { INVOICE_STATES } from '../domain/invoice-state.ts';
import { sortLabels,type InvoiceParams,type loadInvoices } from '../invoice-list.ts';
import { option,pagination,sizes } from './list-pages.ts';
import { esc } from './html.ts';

// Экран счетов: список со статусом оплаты и кнопками переходов.
//
// Кнопки строятся из ТОЙ ЖЕ таблицы состояний, что проверяет API
// (`domain/invoice-state.ts`): кнопка не может появиться там, где переход запрещён.
// Действия делегируют в API — второй реализации перехода нет.

export interface InvoiceRow {
  id: string;
  number: string | null;
  date: string;
  status: string;
  statusTitle: string;
  kind: string;
  amount: string | null;
  counterparty: string | null;
  comment: string | null;
  orderId?:string|null;
  paidAt: string | null;
}

/** Следующий допустимый переход и его подпись. */
const NEXT: Record<string, { to: string; title: string }> = {
  draft: { to: 'sent', title: 'Отправить' },
  sent: { to: 'paid', title: 'Оплатить' },
};

const KIND_TITLES: Record<string, string> = {
  incoming: 'Входящий',
  outgoing: 'Исходящий',
};

function money(value:string|null) {
  if(value==null) return '—';
  const [whole,fraction='']=value.split('.');
  return whole!.replace(/\B(?=(\d{3})+(?!\d))/g,'\u00a0')+','+fraction.padEnd(2,'0')+' ₽';
}

function row(inv: InvoiceRow,postUrl:string): string {
  const next = NEXT[inv.status];
  const button = inv.orderId && next ? `<a href="/documents/supplier-orders/${esc(inv.orderId)}#billing">Счета и оплата</a>` : next
    ? `<button type="button" data-testid="invoice-action-${esc(inv.id)}-${esc(next.to)}"
        hx-post="${esc(postUrl)}" hx-vals='{"id":"${esc(inv.id)}","to":"${esc(next.to)}"}'
        hx-target="#invoices-panel" hx-swap="outerHTML">${esc(next.title)}</button>`
    : '';

  return `<tr id="invoice-${esc(inv.id)}" data-testid="invoice-${esc(inv.id)}" data-status="${esc(inv.status)}">
  <td class="c-code">${esc(inv.number ?? '—')}</td>
  <td class="c-num">${esc(inv.date.split('-').reverse().join('.'))}</td>
  <td>${esc(KIND_TITLES[inv.kind] ?? inv.kind)}</td>
  <td>${esc(inv.counterparty ?? '—')}</td>
  <td class="c-num" data-testid="invoice-amount-${esc(inv.id)}">${esc(money(inv.amount))}</td>
  <td class="c-status" data-testid="invoice-status-${esc(inv.id)}"><span class="s-${esc(inv.status)}">${esc(inv.statusTitle)}</span></td>
  <td>${esc(inv.comment ?? '')}</td>
  <td>${button}</td>
</tr>`;
}

function invoiceFilters(q:InvoiceParams) {
  const field=(key:'number'|'counterparty'|'comment'|'on'|'from'|'to'|'min'|'max',label:string,type='search')=>
    `<label>${label}<input type="${type}" name="${key}" value="${esc(q[key])}"${type==='number'?' min="0" step="0.01"':''}></label>`;
  const select=(key:'status'|'kind',label:string,labels:Record<string,string>)=>
    `<label>${label}<select name="${key}">${option('','Все',q[key])}${
      Object.entries(labels).map(([v,title])=>option(v,title,q[key])).join('')}</select></label>`;
  const current=q.sort+(q.asc?'-asc':'');
  const sorts=Object.entries(sortLabels).map(([key,title])=>
    option(key,title+' ↓',current)+option(key+'-asc',title+' ↑',current)).join('');
  return `<form class="stock-filters invoice-filters" action="/invoices" method="get" id="invoice-filters">
    ${field('number','Номер счёта')}${field('counterparty','Контрагент')}${field('comment','Примечание')}
    ${select('kind','Вид',KIND_TITLES)}
    ${select('status','Состояние',{unpaid:'Неоплаченные',...Object.fromEntries(Object.entries(INVOICE_STATES).map(([k,v])=>[k,v.title]))})}
    ${field('on','За конкретный день','date')}
    ${field('from','Дата с','date')}${field('to','Дата по включительно','date')}
    ${field('min','Сумма от, ₽','number')}${field('max','Сумма до, ₽','number')}
    <label>Сортировка<select name="sort">${sorts}</select></label>
    <label>На странице<select name="size">${sizes.map(n=>option(String(n),String(n),String(q.size))).join('')}</select></label>
    <button class="primary">Применить</button><a class="btn" href="/invoices">Сбросить</a>
  </form>`;
}

export function invoicesPanel(q:InvoiceParams,data:Awaited<ReturnType<typeof loadInvoices>>,message?:string) {
  const {sort,asc,size,page,periodError,...filters}=q;
  const params=new URLSearchParams();
  for (const [key,value] of Object.entries(filters)) if (value) params.set(key,value);
  const filtered=params.size>0;
  params.set('sort',sort+(asc?'-asc':''));
  params.set('size',String(size));
  const pages=pagination('/invoices','счетов',q,data.total,params);
  const quick=([['all','Все'],['unpaid','Неоплаченные'],['paid','Оплаченные'],['draft','Черновики']] as const)
    .map(([key,title])=>{
      const url=new URLSearchParams(params);
      if(key==='all') url.delete('status'); else url.set('status',key);
      return `<a href="/invoices?${esc(url.toString())}" data-state="${key}" ${(q.status||'all')===key?'aria-current="page"':''}>${title} <b>${data.counts[key]}</b></a>`;
    }).join('');
  if (page>1) params.set('page',String(page));
  const postUrl='/ui/invoices/transition?'+params.toString();
  const header=(key:keyof typeof sortLabels)=>{
    const active=key===sort;
    const direction=active?(asc?'ascending':'descending'):'none';
    return `<th aria-sort="${direction}" class="${key==='date'||key==='amount'?'c-num':''}">${sortLabels[key]}${active?(asc?' ↑':' ↓'):''}</th>`;
  };
  const empty=filtered?'По заданным условиям счетов нет. <a href="/invoices">Сбросить фильтры</a>':
    'Счетов нет. Выставьте счёт по заказу или вручную.';
  return `<div id="invoices-panel" data-testid="invoices-panel">
    <header class="invoice-summary">
      <nav aria-label="Состояние оплаты">${quick}</nav>
      <div data-testid="invoices-unpaid">Не оплачено по отбору <strong>${money(data.unpaid)}</strong></div>
    </header>
    <div class="invoice-tools">${invoiceFilters(q)}<span>Счетов по отбору · ${data.total}</span></div>
    ${periodError?`<p role="alert">${esc(periodError)} <a href="/invoices">Сбросить фильтры</a></p>`:''}
    ${message ? `<p class="hint-partial" data-testid="invoices-message">${esc(message)}</p>` : ''}
    ${!data.total ? `<p data-testid="invoices-empty">${periodError?'':empty}</p>` : `
    <div class="stock-scroll"><table class="invoices" data-testid="invoices-table">
      <thead><tr>
        ${header('number')}${header('date')}${header('kind')}${header('counterparty')}
        ${header('amount')}${header('status')}<th>Примечание</th><th>Действие</th>
      </tr></thead>
      <tbody>${data.rows.map(inv=>row(inv,postUrl)).join('\n')}</tbody>
    </table></div>`}
    ${pages}
  </div>`;
}
