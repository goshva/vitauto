import { esc } from './html.ts';
import { processById } from '../domain/process-map.ts';
import { labels,queueLink } from '../process-filter.ts';
import type { Work } from '../process-load.ts';
import type { Reminder,TaskRole } from '../manager-dashboard.ts';
import { roleTitle } from '../domain/roles.ts';

const money=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'});
const kinds=['ready','blocked','waiting'] as const;
const periods={all:'Все',late:'Срок прошёл',today:'Сегодня',later:'Позже',unknown:'Без срока'};
function period(b:Reminder) {
  return b.days===null?'unknown':b.days<0?'late':b.days===0?'today':'later';
}

function reminder(b:Reminder) {
  const key=period(b);
  const invoice='/invoices?number='+encodeURIComponent(b.number??'')+'&amp;kind=incoming#invoice-'+b.id;
  const order=b.order_id?'/documents/supplier-orders/'+b.order_id+'#billing':invoice;
  const transfer=b.p1 && b.order_status==='confirmed' && !b.drafts && Number(b.amount)>0;
  const review=b.order_id && (b.order_status!=='confirmed' || b.drafts || !(Number(b.amount)>0));
  const label=review?'Проверить заказ':transfer?'Передать на M7': 'Проверить оплату';
  const href=transfer?'/line?card='+b.p1:review?order:b.m7?'/documents/supplier-orders/'+b.order_id+'#invoice-'+b.id:invoice;
  return `<article class="md-bill" data-period="${key}" data-testid="reminder-${b.id}">
    <div><span class="md-badge md-${key}">${periods[key]}${b.due?' · '+b.due:''}</span>
    <h3><a href="${invoice}">${esc(b.number||'Счёт без номера')}</a></h3>
    <small>${esc(b.supplier||'Поставщик не указан')}${b.order_number?` · <a href="${order}">${esc(b.order_number)}</a>`:''}</small>
    ${transfer?'<small>Счёт на оплате. Строки заказа ещё на P1.</small>':''}</div>
    <div><strong>${b.amount===null?'Сумма не указана':money.format(Number(b.amount))}</strong>
    <a class="md-action" href="${href}">${label} →</a></div></article>`;
}

function actions(rows:Work[],role:TaskRole,parts:Map<string,string>) {
  const groups=new Map<string,Work[]>();
  for (const l of rows) {
    const key=[l.process,l.step,l.kind,role==='manager'?'':l[role]].join('.');
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(l);
  }
  return kinds.map(k=>{
    const items=[...groups.values()].filter(g=>g[0]!.kind===k).sort((a,b)=>b.length-a.length);
    if (!items.length) return '';
    return `<details class="md-group" ${k==='ready'?'open':''}><summary>${labels[k]} · ${rows.filter(l=>l.kind===k).length}</summary>
      ${items.map(g=>{
        const l=g[0]!;
        const title=processById(l.process??'')?.title ?? 'Без процесса';
        const task=l[role] || l.reason;
        if (role!=='manager') return `<details class="md-orders" ${g.length<=3?'open':''}>
          <summary>${esc(task)} · ${g.length}<small>${esc(title)}${l.step?' · Шаг '+l.step:''}</small></summary>
          ${g.map(x=>`<a class="md-task" href="/line?card=${esc(x.id)}"><div>${esc(x.number)}
            <small>${esc(parts.get(x.id)??'Открыть строку')}</small>
            ${k!=='ready'?'<small>'+esc(x.reason)+'</small>':''}</div><b>Открыть →</b></a>`).join('')}</details>`;
        const href=queueLink(g,l.process??'none',l.step??0,k,role);
        return `<a class="md-task" href="${href}"><div>${esc(task)}<small>${esc(title)} · Шаг ${l.step}</small>
          ${k!=='ready' && g.every(x=>x.reason===l.reason) && task!==l.reason?`<small>${esc(l.reason)}</small>`:''}</div><b>${g.length} →</b></a>`;
      }).join('')}</details>`;
  }).join('') || '<p class="md-empty">Открытых задач нет.</p>';
}

export function tasksView(rows:Work[],bills:Reminder[],role:TaskRole,counts:{role:TaskRole;count:number}[],parts:Map<string,string>) {
  const time=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'}).format(new Date());
  const late=bills.filter(b=>period(b)==='late').length;
  const today=bills.filter(b=>period(b)==='today').length;
  const total=bills.reduce((sum,b)=>sum+Math.round(Number(b.amount)*100),0)/100;
  const manager=role==='manager';
  const overview=`<div class="md" data-testid="${role}-dashboard">
    <header><h1>Ближайшие действия</h1><div>${time} МСК · <a href="/tasks?role=${role}">Обновить</a></div></header>
    ${counts.length?`<nav class="md-roles" aria-label="Задачи по ролям">${counts.map(c=>
      `<a href="/tasks?role=${c.role}" ${role===c.role?'aria-current="page"':''}>${roleTitle(c.role)} <b>${c.count}</b></a>`).join('')}</nav>`:''}
    <div class="md-metrics${manager?'':' md-operational'}">
    ${manager?`<a class="md-metric md-payment" href="#payments"><span>Контроль оплаты</span><b data-testid="md-invoices">${bills.length}</b>
    <small>Срок прошёл · ${late} &nbsp; Сегодня · ${today}</small></a>`:''}
    ${kinds.map(k=>{
      const list=rows.filter(l=>l.kind===k);
      const sales=list.filter(l=>l.operation==='sale').length;
      return `<a class="md-metric md-${k}" href="${queueLink(list,'all',0,k,role)}">
        <span>${labels[k]}</span><b data-testid="md-${k}">${list.length}</b>
        <small>Продажи · ${sales} &nbsp; Закупки · ${list.length-sales}</small>
        ${k==='waiting'?'<small>В ожидании поставки · '+list.filter(x=>x.cause==='delivery').length+'</small>':''}
        ${k==='blocked'?'<small>Заблокировано из-за ошибки · '+list.filter(x=>x.cause==='error').length+'</small>':''}</a>`;
    }).join('')}</div>`;
  const work=`<section><header><h2>Задачи по этапам</h2><a href="/processes">Карта процессов →</a></header>
    <p>${manager?'Количество строк по каждому действию менеджера.':'Раскройте задание и выберите строку заказа.'}</p>${actions(rows,role,parts)}</section>`;
  if (!manager) return overview+work+'</div>';
  return overview+`<div class="md-columns">
      <section id="payments"><header><h2>Проверка фактической оплаты</h2><strong>${money.format(total)}</strong></header>
      <p>Сверьте входящие счета с банковской выпиской. Отметьте оплату только после списания денег. После подтверждения напоминание исчезнет.</p>
      <div class="md-filters" role="group" aria-label="Срок оплаты">${Object.entries(periods).map(([key,title])=>
        `<button type="button" data-period-filter="${key}" aria-pressed="${key==='all'}">${title} · ${key==='all'?bills.length:bills.filter(b=>period(b)===key).length}</button>`).join('')}</div>
      ${bills.map(reminder).join('')}
      <p class="md-empty" role="status" ${bills.length?'hidden':''}>${bills.length?'Нет счетов с таким сроком.':'Нет счетов для проверки.'}</p></section>
      ${work}
    </div></div><script src="/static/manager.js" defer></script>`;
}
