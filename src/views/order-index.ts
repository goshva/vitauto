import { readyOrders, type ReadyGroup } from '../order-ready.ts';
import { pool } from '../db.ts';
import { esc } from './html.ts';
import type { FilterValues } from './filters.ts';
import { stepAt } from '../domain/step-move.ts';

import { routePercent } from '../domain/route-progress.ts';

type Part = { positions:[string|null,number|null][]; no:string; total:number; active:number; stages:string[] };
type Order = { key:string; number:string; customer:string; day:string; parts:Part[]; total:number; active:number; found:string };
const limit = 40;
const view = (op:string)=>op==='purchase'?'purchases':'sales';

function percent(parts:Part[]) {
  const values=parts.flatMap(p=>p.positions);
  return Math.round(values.reduce((sum,[id,n])=>sum+routePercent(id,n),0)/values.length);
}

function meter(parts:Part[]) {
  const value=percent(parts);
  return `<span class="order-progress" style="--pct:${value}%" title="Среднее прохождение по всем строкам"><i aria-hidden="true"></i>${value}%</span>`;
}

async function orders(operation:string, search:string, offset:number, key?:string) {
  const {rows}=await pool.query<Order>(`
    with items as (
      select o.order_key as key, o.part_no, o.active, l.order_date,l.process_id,l.process_step,
        coalesce(nullif(trim(case when l.operation='purchase' then so.number end),''),
          nullif(trim(co.number),''),nullif(trim(l.internal_order_number),''),
          nullif(trim(f.client_order_number),''),nullif(trim(co.client_order_number),'')) as num,
        coalesce(cp.name,cu.name) as customer,
        concat_ws(' ',co.client_order_number,f.client_order_number,l.internal_order_number) as refs,
        case when o.active then coalesce(l.process_id || '/' || l.process_step,'-') end as stage
      from line_order_scope o join line l on l.id=o.id
      left join customer_order co on co.id=l.customer_order_id
      left join supplier_order so on so.id=l.supplier_order_id
      left join line_fact f on f.id=l.id
      left join counterparty cu on cu.id=coalesce(l.customer_id,co.counterparty_id)
      left join counterparty cp on cp.id=l.supplier_id and l.operation='purchase'
      where o.operation=$1 and ($2::text is null or o.order_key=$2)
    ), parts as (
      select key,part_no,min(num) num,min(customer) customer,min(order_date) as first_date,
        count(*) total,count(*) filter(where active) active,
        json_agg(json_build_array(process_id,process_step)) positions,
        array_agg(distinct stage order by stage) filter(where stage is not null) as stages,
        bool_or(concat_ws(' ',num,customer,refs,part_no) ilike '%' || $3 || '%') matches
      from items group by key,part_no
    )
    select key,coalesce(min(num),'Без номера · ' || left(key,6)) as number,
      coalesce(min(customer),'—') as customer, to_char(min(first_date),'DD.MM.YYYY') as "day",
      sum(total)::int total,sum(active)::int active,count(*) over() as found,
      json_agg(json_build_object('no',part_no::text,'total',total,'active',active,
        'positions',positions,'stages',coalesce(stages,'{}')) order by part_no) as parts
    from parts group by key having bool_or(matches)
    order by min(first_date) desc nulls last,key limit $4 offset $5`,
    [operation,key??null,search,limit,offset]);
  return rows;
}

function stageLabel(part:Part) {
  if (!part.active) return 'Завершено';
  if (part.stages.length>1) return 'Разные этапы ('+part.stages.length+')';
  const [id,n] = (part.stages[0]??'').split('/');
  const step = stepAt(id!,Number(n));
  return step ? step.nodes.join(' / ')+' · '+step.titles.join(' / ') : 'Без процесса';
}

function partLabel(p:Part) {
  return p.no==='0' ? 'Основная часть' : 'Подзаказ №'+p.no;
}

function sendDialog(o:Order, groups:ReadyGroup[],op:string,page:number,search:string) {
  if (!groups.length) return '';
  return `<dialog class="send-dialog" aria-label="Перевод готовых строк">
    <form hx-post="/ui/lines/send-order" hx-target="#lines-panel" hx-swap="outerHTML" hx-disabled-elt="find button[type=submit]">
      <strong>Заказ ${esc(o.number)} · Следующий шаг</strong>
      <input type="hidden" name="key" value="${o.key}">
      <input type="hidden" name="view" value="${view(op)}">
      <input type="hidden" name="number" value="${esc(search)}">
      <input type="hidden" name="page" value="${page}">
      <input type="hidden" name="confirmed" value="true">
      <p>Неготовые строки останутся на текущем шаге. При частичном переходе выделится подзаказ. Группы обрабатываются независимо.</p>
      ${groups.length>1?'<button type="button" data-all-ready>Выбрать все готовые</button>':''}
      ${groups.map(g=>`<label><input type="checkbox" name="group" value="${g.token}" data-count="${g.lines.length}" data-part="${g.lines[0]!.part}">
        <span>${partLabel(o.parts.find(p=>p.no===g.lines[0]!.part)!)} · строк ${g.lines.length}<small>${esc(g.label)}</small></span></label>`).join('')}
      <p role="alert"></p>
      <footer><button type="button" data-cancel-send>Отмена</button><button type="submit">Отправить</button></footer>
    </form>
  </dialog>`;
}

export async function orderIndex(op:string,filters:FilterValues,role:string,message='') {
  const search = filters.number?.trim()??'';
  const page = Math.max(1,Number(filters.page)||1);
  const rows = await orders(op,search,(page-1)*limit);
  const count = Number(rows[0]?.found??0);
  const listUrl = (p:number)=>'/lines?'+esc(new URLSearchParams({mode:'orders',view:view(op),number:search,page:String(p)}).toString());
  const ready=await readyOrders(rows.map(o=>o.key),op,role);
  const rendered = rows.map(o=>{
    const groups=ready.get(o.key)??[];
    const send=(part?:Part)=>{
      const n=groups.filter(g=>!part || g.lines[0]!.part===part.no).reduce((sum,g)=>sum+g.lines.length,0);
      return `<span class="ready-total">Готово ${n} из ${(part??o).active}</span>`+
        (n?` <button type="button" data-send-part="${part?.no??''}">Отправить →</button>`:'');
    };
    const url = '/lines?tasks=all&amp;view='+view(op)+'&amp;orderKey='+o.key;
    const split = o.parts.length>1 || o.parts[0]!.no!=='0';
    return `<tr>
      <td><a href="${url}" data-testid="open-order">${esc(o.number)}</a><small>${esc(o.day??'')}</small></td>
      <td>${esc(o.customer)}</td>
      <td>${send()}${sendDialog(o,groups,op,page,search)}</td><td>${meter(o.parts)}</td>
      <td>${split ? `<details><summary>Части заказа · ${o.parts.length}</summary>${o.parts.map(p=>
        `<div class="part-row"><a class="order-part" href="${url}&amp;part=${p.no}">${partLabel(p)} · ${p.active} из ${p.total}${meter([p])}<small>${esc(stageLabel(p))}</small></a>${send(p)}</div>`).join('')}</details>`
        : esc(stageLabel(o.parts[0]!))}</td>
      <td><a href="${url}">Строки →</a></td>
    </tr>`;
  }).join('');
  return `<div id="lines-panel" data-testid="lines-panel" class="order-browser">
    <nav class="order-nav"><a href="/lines?view=${view(op)}&amp;tasks=all">Все строки</a>
      ${['sale','purchase'].map(v=>`<a href="/lines?mode=orders&amp;view=${view(v)}" ${v===op?'aria-current="page"':''}>${v==='sale'?'Продажи':'Закупки'}</a>`).join('')}
      <form action="/lines" method="get"><input type="hidden" name="mode" value="orders">
        <input type="hidden" name="view" value="${view(op)}">
        <input type="search" name="number" placeholder="Номер или контрагент" aria-label="Номер или контрагент" value="${esc(search)}">
        <button>Найти</button></form>
    </nav>
    ${message?`<p role="status">${esc(message)}</p>`:''}
    <div class="order-list"><table data-testid="order-index">
      <thead><tr><th>Заказ</th><th>Контрагент</th><th>Готовность активных строк</th><th>Прогресс</th><th>Этап работы</th><th></th></tr></thead>
      <tbody>${rendered||'<tr><td colspan="6">Нет заказов по этому запросу</td></tr>'}</tbody>
    </table></div>
    <nav class="order-nav">${page>1?`<a href="${listUrl(page-1)}">← Назад</a>`:''}
      <span>Заказов · ${count}</span>${page*limit<count?`<a href="${listUrl(page+1)}">Далее →</a>`:''}</nav>
  </div>`;
}

export async function orderBar(op:string,filters:FilterValues) {
  const index = `<a href="/lines?mode=orders&amp;view=${view(op)}" data-testid="orders-view">Список заказов</a>`;
  if (!filters.orderKey) return `<nav class="order-browser order-nav">${index}</nav>`;
  const [o] = await orders(op,'',0,filters.orderKey);
  if (!o) return `<nav class="order-browser order-nav">${index} / Заказ не найден</nav>`;
  const url = '/lines?tasks=all&amp;view='+view(op)+'&amp;orderKey='+o.key;
  return `<nav class="order-browser order-nav">${index} / <a href="${url}">${esc(o.number)}</a>
    <strong>${esc(o.customer)}</strong> <span>Активно ${o.active} из ${o.total}</span> ${meter(o.parts)}
    ${o.parts.length>1 || o.parts[0]!.no!=='0' ? o.parts.map(p=>
      `<a href="${url}&amp;part=${p.no}" ${filters.part===p.no?'aria-current="page"':''}
        title="${esc(stageLabel(p))}">${partLabel(p)} · ${p.active} · ${percent([p])}%</a>`).join(''):''}
    ${o.total>500?'<span>Показаны первые 500 строк. Уточните отбор.</span>':''}
  </nav>`;
}
