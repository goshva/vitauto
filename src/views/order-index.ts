import { readyOrders, type ReadyGroup } from '../order-ready.ts';
import { pool } from '../db.ts';
import { finalSql } from '../domain/final-line.ts';
import { esc, icon } from './html.ts';
import type { FilterValues } from './filters.ts';
import { stepAt } from '../domain/step-move.ts';

import { routePercent } from '../domain/route-progress.ts';
import { STATUSES, statusTitle } from '../domain/status.ts';

type Order = { key:string; number:string; customer:string; day:string; positions:[string|null,number|null][]; stages:string[]; total:number; active:number; found:string };
const limit = 40;
const view = (op:string)=>op==='purchase'?'purchases':'sales';

function percent(order:Order) {
  const values=order.positions;
  return Math.round(values.reduce((sum,[id,n])=>sum+routePercent(id,n),0)/values.length);
}

function meter(order:Order) {
  const value=percent(order);
  return `<span class="order-progress" style="--pct:${value}%" title="Среднее прохождение по всем строкам"><i aria-hidden="true"></i>${value}%</span>`;
}

// TODO(АРМ): Проверить сортировку заказов одного дня по времени создания, показывать часы и минуты и добавить фильтр «Сегодня».
async function orders(operation:string, search:string, offset:number, key?:string, filters:FilterValues={}) {
  const {rows}=await pool.query<Order>(`
    with items as (
      select o.order_key as key, not ${finalSql()} as active, l.order_date,l.process_id,l.process_step,l.status,
        coalesce(nullif(trim(case when l.operation='purchase' then so.number end),''),
          nullif(trim(co.number),''),nullif(trim(l.internal_order_number),''),
          nullif(trim(f.client_order_number),''),nullif(trim(co.client_order_number),'')) as num,
        coalesce(cp.name,cu.name) as customer,
        concat_ws(' ',co.client_order_number,f.client_order_number,l.internal_order_number) as refs,
        case when not ${finalSql()} then coalesce(l.process_id || '/' || l.process_step,'-') end as stage
      from line_order_scope o join line l on l.id=o.id
      left join customer_order co on co.id=l.customer_order_id
      left join supplier_order so on so.id=l.supplier_order_id
      left join line_fact f on f.id=l.id
      left join counterparty cu on cu.id=coalesce(l.customer_id,co.counterparty_id)
      left join counterparty cp on cp.id=l.supplier_id and l.operation='purchase'
      where o.operation=$1 and ($2::text is null or o.order_key=$2)
    )
    select key,coalesce(min(num),'Без номера · ' || left(key,6)) as number,
      coalesce(min(customer),'—') as customer, to_char(min(order_date),'DD.MM.YYYY') as "day",
      count(*)::int total,(count(*) filter(where active))::int active,count(*) over() as found,
      json_agg(json_build_array(process_id,process_step)) positions,
      coalesce(array_agg(distinct stage order by stage) filter(where stage is not null),'{}') as stages
    from items group by key having bool_or(concat_ws(' ',num,customer,refs) ilike '%' || $3 || '%')
      and ($6='' or bool_or(customer ilike '%' || $6 || '%'))
      and ($7='' or bool_or(status::text=$7))
      and ($8='' or to_char(min(order_date),'YYYY-MM-DD') >= $8)
      and ($9='' or to_char(min(order_date),'YYYY-MM-DD') <= $9)
    order by min(order_date) desc nulls last,key limit $4 offset $5`,
    [operation,key??null,search,limit,offset,filters.customer?.trim()??'',filters.status??'',filters.dateFrom??'',filters.dateTo??'']);
  return rows;
}

function stageLabel(order:Order) {
  if (!order.active) return 'Завершено';
  if (order.stages.length>1) return 'Разные этапы ('+order.stages.length+')';
  const [id,n] = (order.stages[0]??'').split('/');
  const step = stepAt(id!,Number(n));
  return step ? step.nodes.join(' / ')+' · '+step.titles.join(' / ') : 'Без процесса';
}

function sendDialog(o:Order, groups:ReadyGroup[],op:string,page:number,params:URLSearchParams) {
  if (!groups.length) return '';
  return `<dialog class="send-dialog" aria-label="Перевод готовых строк">
    <form hx-post="/ui/lines/send-order" hx-target="#lines-panel" hx-swap="outerHTML" hx-disabled-elt="find button[type=submit]">
      <strong>Заказ ${esc(o.number)} · Следующий шаг</strong>
      <input type="hidden" name="key" value="${o.key}">
      <input type="hidden" name="view" value="${view(op)}">
      ${Array.from(params,([name,value])=>`<input type="hidden" name="${name}" value="${esc(value)}">`).join('')}
      <input type="hidden" name="page" value="${page}">
      <input type="hidden" name="confirmed" value="true">
      <p>Неготовые строки останутся на текущем шаге. Группы обрабатываются независимо.</p>
      ${groups.length>1 && groups.some(g=>!g.lines[0]?.receiptShipment)?'<button type="button" data-all-ready>Выбрать все готовые</button>':''}
      ${groups.some(g=>g.lines[0]?.receiptShipment)?'<p>Получение клиентом подтвердите отдельно по каждой ведомости.</p>':''}
      ${groups.map(g=>`<label><input type="checkbox" name="group" ${g.lines[0]?.receiptShipment?'data-receipt':''} value="${g.token}" data-count="${g.lines.length}">
        <span>Строк · ${g.lines.length}<small>${esc(g.label)}</small></span></label>`).join('')}
      <p role="alert"></p>
      <footer><button type="button" data-cancel-send>Отмена</button><button type="submit">Отправить</button></footer>
    </form>
  </dialog>`;
}

export async function orderIndex(op:string,filters:FilterValues,role:string,message='') {
  const search = filters.number?.trim()??'';
  const page = Math.max(1,Number(filters.page)||1);
  const params=new URLSearchParams();
  for (const key of ['number','customer','status','dateFrom','dateTo'] as const) {
    if (filters[key]) params.set(key,filters[key]);
  }
  const rows = await orders(op,search,(page-1)*limit,undefined,filters);
  const count = Number(rows[0]?.found??0);
  const listUrl = (p:number)=>'/lines?'+esc(new URLSearchParams({mode:'orders',view:view(op),...Object.fromEntries(params),page:String(p)}).toString());
  const ready=await readyOrders(rows.map(o=>o.key),op,role);
  const rendered = rows.map(o=>{
    const groups=ready.get(o.key)??[];
    const readyCount=groups.reduce((sum,g)=>sum+g.lines.length,0);
    const send=`<span class="ready-total">Готово ${readyCount} из ${o.active}</span>`+
      (readyCount?' <button type="button" data-send-order>Отправить →</button>':'');
    const url = '/lines?tasks=all&amp;view='+view(op)+'&amp;orderKey='+o.key;
    return `<tr>
      <td><a href="${url}" data-testid="open-order">${esc(o.number)}</a><small>${esc(o.day??'')}</small></td>
      <td class="order-party">${esc(o.customer)}</td>
      <td class="order-stage">${esc(stageLabel(o))}</td>
      <td class="order-ready"><div>${send}</div>${sendDialog(o,groups,op,page,params)}</td>
      <td class="order-meter">${meter(o)}</td>
      <td class="order-open"><a href="${url}">Строки →</a></td>
    </tr>`;
  }).join('');
  return `<div id="lines-panel" data-testid="lines-panel" class="order-browser order-index">
    <header><h2>Список заказов <span>${count}</span></h2><a href="/lines?view=${view(op)}&amp;tasks=all">Все строки →</a></header>
    <div class="order-register">
    <nav class="order-nav order-controls" aria-label="Вид и поиск заказов">
      <div>${['sale','purchase'].map(v=>`<a href="/lines?mode=orders&amp;view=${view(v)}" ${v===op?'aria-current="page"':''}>${v==='sale'?'Продажи':'Закупки'}</a>`).join('')}</div>
      <form action="/lines" method="get"><input type="hidden" name="mode" value="orders">
        <input type="hidden" name="view" value="${view(op)}">
        <label>Номер или контрагент<input type="search" name="number" placeholder="Номер или контрагент" value="${esc(search)}"></label>
        <label>Контрагент<input type="search" name="customer" value="${esc(filters.customer)}"></label>
        <label>Состояние строки<select name="status"><option value="">Все</option>${STATUSES.map(s=>`<option value="${s}" ${filters.status===s?'selected':''}>${esc(statusTitle(s))}</option>`).join('')}</select></label>
        <label>Дата заказа с<input type="date" name="dateFrom" value="${esc(filters.dateFrom)}"></label>
        <label>По<input type="date" name="dateTo" value="${esc(filters.dateTo)}"></label>
        <button>Применить</button></form>
    </nav>
    ${message?`<p role="status">${esc(message)}</p>`:''}
    <div class="order-list"><table data-testid="order-index">
      <thead><tr><th>Заказ и дата</th><th>Контрагент</th><th>Этап работы</th><th>Готовность активных строк</th><th>Прогресс</th><th aria-label="Открыть заказ"></th></tr></thead>
      <tbody>${rendered||'<tr><td colspan="6">Нет заказов по этому запросу</td></tr>'}</tbody>
    </table></div>
    <nav class="order-nav order-pages" aria-label="Страницы заказов">${page>1?`<a href="${listUrl(page-1)}">← Назад</a>`:''}
      <span>${count ? ((page-1)*limit+1)+'–'+Math.min(page*limit,count)+' из '+count : 'Заказов · 0'}</span>${page*limit<count?`<a href="${listUrl(page+1)}">Далее →</a>`:''}</nav>
    </div>
  </div>`;
}

export async function orderBar(op:string,filters:FilterValues) {
  if (!filters.orderKey) return '';
  const [o] = await orders(op,'',0,filters.orderKey);
  if (!o) return '';
  const url = '/lines?tasks=all&amp;view='+view(op)+'&amp;orderKey='+o.key;
  return `<nav class="order-browser order-nav"><a href="${url}">${esc(o.number)}</a>
    <strong title="${esc(o.customer)}">${esc(o.customer)}</strong> <span class="order-active" title="Активно ${o.active} из ${o.total}"><span class="active-caption">Активно </span><span class="active-symbol">${icon('lines')}</span>${o.active}/${o.total}</span> ${meter(o)}
  </nav>`;
}
