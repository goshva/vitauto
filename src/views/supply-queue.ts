import { esc } from './html.ts';
import { newPurchaseButton } from './purchase.ts';
import { statusTitle } from '../domain/status.ts';
import type { Demand, Bill } from '../supply-queue.ts';

const labels = { buy:'Требуется закупка', bills:'Ожидают оплаты', transit:'В пути', late:'Просрочено', undated:'Срок не указан', selected:'Отмеченные' };
type Filter = keyof typeof labels;
const num = (n: number) => n.toLocaleString('ru-RU',{maximumFractionDigits:3});
const url = (values: string[]) => '/supply?filter=' + encodeURIComponent(values.join(',') || 'all');
const invoiceLink = (b: Bill) => `<a href="/invoices#invoice-${esc(b.id)}">${esc(b.number)}</a>`;
function detail(id: string, type: string, label: string) {
  return `<details><summary hx-get="/ui/supply/${id}/${type}" hx-trigger="click once" hx-target="next div">${esc(label)}</summary><div></div></details>`;
}
export function queuePanel(rows: Demand[], bills: Bill[], raw = 'action', canBuy = false, canMove = false, showAmounts = false) {
  const active = [...new Set(raw.split(',').filter(k => Object.hasOwn(labels,k)))] as Filter[];
  const actionOnly = raw === 'action';
  const open = bills.filter(b => b.status === 'sent');
  const orders = new Map<string,{ transit:boolean; days:number|null }>();
  const billOrders = new Set(open.map(b => b.order_id));
  const state = rows.map(r => {
    const pending = r.deliveries.filter(d => d.remaining > 0);
    for (const d of pending) orders.set(d.id,{transit:d.transit || !!orders.get(d.id)?.transit,days:d.days});
    const lateDays = Math.max(0,...pending.map(d => d.days ?? 0));
    const flags = { buy:r.buy>0, bills:r.deliveries.some(d=>billOrders.has(d.id)), transit:pending.some(d=>d.transit),
      late:lateDays>0, undated:pending.some(d=>d.days==null), selected:r.selected };
    const action = r.uncertain || flags.buy || flags.bills || flags.late || flags.undated ||
      (!pending.length && r.missing>0 && ['new','in_work'].includes(r.status)) ||
      ['reserve','acceptance','to_stock','assembly'].includes(r.status);
    return {r, pending, flags, lateDays, action};
  });
  const shown = state.filter(s => (!actionOnly || s.action) && active.every(k=>s.flags[k])).sort((a,b)=>b.lateDays-a.lateDays);
  const toggle = (k: Filter) => url(active.includes(k) ? active.filter(x=>x!==k) : [...active,k]);
  const deliveries = [...orders.values()];
  const cards: [Filter,number,string][] = [
    ['buy',state.filter(s=>s.flags.buy).length,'позиций с дефицитом'],
    ['bills',open.length,showAmounts ? num(open.reduce((s,b)=>s+b.amount,0))+' ₽ к оплате' : 'входящих счетов'],
    ['transit',deliveries.filter(d=>d.transit).length,'сегодня · '+deliveries.filter(d=>d.transit && d.days===0).length],
    ['late',deliveries.filter(d=>(d.days??0)>0).length,'поставок с остатком к получению'],
  ];
  const table = shown.map(({r,pending,flags,lateDays}) => {
    const targetBill = flags.bills && open.find(b=>r.deliveries.some(d=>d.id===b.order_id));
    const inbound = pending.reduce((s,d)=>s+(d.transit?d.remaining:0),0);
    const button = (action:string,title:string) => `<button type="button" class="supply-action" data-action="${action}" data-id="${r.id}" data-version="${r.version??''}">${esc(title)}</button>`;
    const match = r.matchVersion && canBuy ? `<details><summary>${r.part?'Исправить подбор':'Опознать деталь'}</summary>
      <form class="supply-match" data-id="${r.id}" data-version="${r.matchVersion}" data-previous="${r.part??''}">
        <label>Исходный артикул · ${esc(r.original)}<input type="search" class="part-search" placeholder="Артикул или название" required minlength="3"></label>
        <select name="nomenclatureId" aria-label="Деталь из каталога" required><option value="">Введите запрос</option></select>
        <button type="submit">Сопоставить</button><output role="alert"></output>
      </form></details>` : '';
    let next: string;
    if (targetBill) next = `<a href="/invoices#invoice-${targetBill.id}">Открыть счёт</a>`;
    else if (!r.part) next = match || '<a href="/unidentified">Опознать деталь</a>';
    else if (r.mixedBranch) next = `<a href="/line?card=${r.id}">Открыть смешанный заказ</a>`;
    else if (['reserve','to_stock','acceptance','assembly'].includes(r.status) && canMove && !r.uncertain)
      next = r.status==='assembly' ? button('ready_to_ship','Отметить сборку') : button('assembly','На комплектацию');
    else if (r.awaitingPurchase && !r.deliveries.length) next = `<a href="/line?card=${r.id}">Подбор и закупка · M4</a>`;
    else if (r.status==='new' && r.free>0 && !r.reserved && !r.deliveries.length && canMove && r.mayReserve!==false)
      next = button('reserve','Зарезервировать '+num(Math.min(r.quantity,r.free))) + detail(r.id,'stock','Выбрать зону');
    else if (r.uncertain) next = detail(r.id,'docs','Проверить привязку');
    else if (pending.length) next = `<a href="/documents/supplier-orders/${pending[0]!.id}">${r.status==='in_transit'?'К приёмке заказа':'Открыть заказ поставщику'}</a>`;
    else if (r.buy && canBuy) next = detail(r.id,'offers','Выбрать поставщика');
    else next = detail(r.id,'docs','Документы заказа');
    if(r.part) next+=match;
    if(r.reserved>0 && r.status==='reserve' && canMove) next+=` <a href="/line?card=${r.id}">Управление резервом</a>`;
    return `<tr id="supply-${r.id}" data-testid="row-${r.id}"><td><input type="checkbox" class="supply-select" data-id="${r.id}" aria-label="Отметить строку" ${r.selected?'checked':''}></td>
      <td>${r.urgent?'<mark>Срочно</mark> ':''}${detail(r.id,'docs',r.number)}<small>${esc(r.customer)}</small></td>
      <td>${detail(r.id,'stock',r.name)}<small>${esc(r.article)}</small></td><td>${esc(statusTitle(r.status))}</td>
      <td>${r.quantity==null?'—':num(r.quantity)}</td><td>${num(r.reserved)}</td><td>${num(inbound)}</td>
      <td>${r.uncertain?'Нет привязки': ['assembly','ready_to_ship','acceptance','to_stock'].includes(r.status)?'—':num(r.missing)}</td>
      <td>${detail(r.id,'offers',r.deliveries[0]?.supplier || 'Варианты поставки')}<small>${pending.map(d=>esc(d.due || 'Срок не указан')).join(' · ')}${lateDays?' · просрочка '+lateDays+' дн.':''}</small></td><td>${next}</td></tr>`;
  }).join('');
  const invoices = active.includes('bills') ? open.filter(b => active.length===1 || shown.some(s=>s.r.deliveries.some(d=>d.id===b.order_id))) : [];
  return `<section data-testid="supply-panel" class="supply-queue"><div class="supply-kpis">${cards.map(([k,n,sub])=>
    `<a href="${toggle(k)}" ${active.includes(k)?'aria-current="true"':''}><span>${labels[k]}</span><strong>${n}</strong><small>${sub}</small></a>`).join('')}</div>
    <nav class="supply-filters" aria-label="Отбор очереди"><a href="/supply" ${actionOnly?'aria-current="true"':''}>Требует действия</a>
    <a href="/order-actions">Возвраты и оплаты</a>
    <a href="${url([])}" ${!active.length&&!actionOnly?'aria-current="true"':''}>Все позиции</a>
    ${(['undated','selected'] as const).filter(k=>!active.includes(k)).map(k=>`<a href="${toggle(k)}">${labels[k]}</a>`).join('')}
    ${active.map(k=>`<a href="${toggle(k)}" aria-current="true" title="Снять фильтр">${labels[k]} ×</a>`).join('')}</nav>
    ${invoices.length?`<details open><summary>Счета к оплате · ${invoices.length}</summary><ul>${invoices.map(b=>`<li>${invoiceLink(b)} · ${esc(b.supplier)}${showAmounts?' · '+num(b.amount??0)+' ₽':''}</li>`).join('')}</ul></details>`:''}
    ${canBuy ? newPurchaseButton() + '<div id="purchase-panel" data-testid="purchase-panel"></div>' : ''}
    <p role="status" class="supply-feedback">Строк в очереди · ${shown.length}</p>
    ${table?`<div class="supply-scroll"><table><thead><tr>${['Выбор','Заказ · заказчик','Деталь · артикул','Состояние','Нужно','Резерв заказа','В пути','Осталось обеспечить','Поставщик · срок','Следующее действие'].map(t=>`<th>${t}</th>`).join('')}</tr></thead><tbody>${table}</tbody></table></div>`:'<p data-testid="supply-empty">По этому отбору строк нет.</p>'}</section>`;
}
