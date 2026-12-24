import { staff,roleWork,type Work } from '../process-load.ts';
import { processTimeline } from '../process-review.ts';
import { esc } from './html.ts';
import { labels,queueLink } from '../process-filter.ts';
import { STATUSES,statusTitle } from '../domain/status.ts';
import { ROLE_TITLES, type Process, TOTAL_STEPS, PROCESSES } from '../domain/process-map.ts';


function summaryTable(all:Work[],selected:Process|null) {
  const statuses=STATUSES.filter(code=>all.some(l=>l.status===code));
  function row(p:Process|null,items:Work[],unassigned=false) {
    const id=p?.id ?? (unassigned?'none':'all');
    const active=items.filter(l=>l.kind!=='done');
    const title=p?.title ?? (unassigned?'Без процесса':'Все процессы');
    const link=(rows:Work[],kind:'all'|'active',status?:string)=>rows.length?
      `<a href="${queueLink(rows,id,0,kind,'admin',status)}" aria-label="${esc(title)} · ${status?esc(statusTitle(status)):kind==='all'?'Все строки':'В работе'} · ${rows.length}">${rows.length}</a>`:'—';
    const name=unassigned?title:p?`<a href="/processes/${id}" data-testid="process-${id}"
      hx-get="/ui/processes/panel?process=${id}" hx-target="#process-panel" hx-swap="outerHTML show:window:top"
      hx-push-url="/processes/${id}">${esc(title)}</a>`:'<a href="/processes">Все процессы</a>';
    return `<tr ${!unassigned && selected===p?'aria-current="page"':''}>
      <th scope="row">${name}</th><td>${link(active,'active')}</td><td>${link(items,'all')}</td>
      ${statuses.map(code=>`<td>${link(items.filter(l=>l.status===code),'all',code)}</td>`).join('')}</tr>`;
  }
  const missing=all.filter(l=>!l.process);
  return `<h3>Процессы и состояния</h3>
    <p class="hint">Нажмите название процесса, чтобы открыть его этапы. Числа ведут к строкам заказов. В столбце «В работе» только активные задачи, в состояниях — все строки.</p>
    <div class="pl-scroll" tabindex="0" role="region" aria-label="Сводка по процессам">
    <table class="pl-matrix" data-testid="stats-by-status">
    <thead><tr><th scope="col">Процесс</th><th scope="col">В работе</th><th scope="col">Всего</th>
    ${statuses.map(code=>`<th scope="col" data-testid="stat-${code}">${esc(statusTitle(code))}</th>`).join('')}</tr></thead>
    <tbody data-testid="process-list">${row(null,all)}
    ${PROCESSES.map(p=>row(p,all.filter(l=>l.process===p.id))).join('')}
    ${missing.length?row(null,missing,true):''}</tbody></table></div>`;
}

const kinds=['ready','blocked','waiting'] as const;
const count=(rows:Work[],kind:Work['kind'])=>rows.filter(l=>l.kind===kind).length;

function breakdown(rows:Work[],role:typeof staff[number]) {
  return kinds.map(kind=>{
    const groups=new Map<string,Map<string,{name:string;n:number}>>();
    for(const l of rows) {
      if(l.kind!==kind) continue;
      const reason=kind==='ready' && role!=='admin' ? l[role] || l.reason : l.reason;
      const process=PROCESSES.find(p=>p.id===l.process);
      const title=(process?process.title+' · ':'')+(l.step?'Шаг '+l.step+' · ':'')+reason;
      if(!groups.has(title)) groups.set(title,new Map());
      const orders=groups.get(title)!;
      const url=l.key?'/lines?tasks=all&amp;view='+(l.operation==='purchase'?'purchases':'sales')+'&amp;orderKey='+encodeURIComponent(l.key):'';
      const order=orders.get(url) ?? {name:l.number,n:0};
      order.n++;
      orders.set(url,order);
    }
    if(!groups.size) return '';
    return `<section><b class="pl-${kind}">${labels[kind]} · ${count(rows,kind)}</b>
      ${[...groups].map(([reason,orders])=>`<details><summary>${esc(reason)} · ${[...orders.values()].reduce((a,b)=>a+b.n,0)}</summary>
        <div class="pl-links">${[...orders].map(([url,o])=>url?`<a href="${url}">${esc(o.name)}${o.n>1?' × '+o.n:''}</a>`:esc(o.name)).join(' ')}</div></details>`).join('')}</section>`;
  }).join('');
}

function workload(rows:Work[],id:string) {
  return `<div class="pl-table" data-testid="role-load">
    <div class="pl-row pl-head"><span>Роль</span>${kinds.map(k=>`<span>${labels[k]}</span>`).join('')}<span>Всего</span></div>
    ${staff.map(role=>{
      const own=rows.filter(l=>l.roles.includes(role)).map(l=>roleWork(l,role));
      const name=ROLE_TITLES[role==='mechanic'?'chief_mechanic':role];
      const row=`<span>${name}${role==='admin'?'<small>Все роли</small>':''}</span>
        ${kinds.map(k=>{
          const subset=own.filter(l=>l.kind===k);
          const test='data-testid="load-'+role+'-'+k+'"';
          return subset.length?`<a class="pl-${k}" href="${queueLink(subset,id,0,k,role)}" ${test}>${subset.length}</a>`:`<span ${test}>0</span>`;
        }).join('')}
        <strong>${own.length}</strong>`;
      return own.length?`<details><summary class="pl-row">${row}</summary><div class="pl-breakdown">${breakdown(own,role)}</div></details>`
        :`<div class="pl-row pl-empty">${row}</div>`;
    }).join('')}
  </div>
  <p class="hint">Нажмите число, чтобы открыть строки. Раскройте роль, чтобы увидеть действия, причины задержек и заказы. Одна строка — один текущий шаг. Администратор видит все роли без повторов.</p>`;
}

// TODO(АРМ): Вывести последний запущенный процесс и следующее действие над свёрнутой сводкой. Пояснить переход от закупки к отгрузке.
export function processPanel(selected:Process|null,all:Work[]) {
  const p=selected ?? PROCESSES[0]!;
  const active=all.filter(l=>l.kind!=='done');
  const rows=selected?active.filter(l=>l.process===p.id):active;
  const timeline=processTimeline(p.id)!;
  const steps=p.steps.map((s,i)=>{
    const lines=active.filter(l=>l.process===p.id && l.step===s.n);
    const t=timeline.steps[i]!;
    return `<li class="step" data-testid="step-${s.n}"><span class="step-n">${s.n}</span>
      <div class="step-body"><span class="step-title">${esc(t.title)}</span>
      <span class="step-role">${esc(t.roles)} · ${esc(t.code)}</span>
      ${s.note && p.id!=='virtual_buy'?`<span class="step-note">${esc(s.note)}</span>`:''}
      <div class="pl-tags">${kinds.filter(k=>count(lines,k)).map(k=>`<a class="pl-${k}" href="${queueLink(lines.filter(l=>l.kind===k),p.id,s.n,k)}">${labels[k]} · ${count(lines,k)}</a>`).join('')}</div></div>
      <div class="step-state">${s.status?`<span class="s-${s.status}" data-testid="step-status-${s.n}">${esc(statusTitle(s.status))}</span>`:''}
      <a class="step-count${lines.length?' step-count-live':''}" ${lines.length?`href="${queueLink(lines,p.id,s.n,'active')}"`:''} data-testid="step-count-${s.n}">${lines.length}</a></div></li>`;
  }).join('');
  return `<div id="process-panel" data-testid="process-panel" data-process="${p.id}">
    <div class="pl-main"><h2 ${selected?'data-testid="process-title"':''}>${selected?esc(p.title):'Все процессы'}</h2>
    <p class="hint" data-testid="map-summary">Процессов · ${selected?1:PROCESSES.length} &nbsp; Шагов по схеме · ${selected?p.steps.length:TOTAL_STEPS}</p>
    ${workload(rows,selected?.id ?? 'all')}
    <h3 ${selected?'':'data-testid="process-title"'}>${selected?'Этапы процесса':esc(p.title)}</h3>
    <p class="hint" data-testid="scheme-legend">У каждого шага показаны активные строки этого процесса. Завершённые строки исключены.</p>
    <ol class="scheme" data-testid="process-scheme">${steps}</ol></div>
    ${summaryTable(all,selected)}</div>`;
}
