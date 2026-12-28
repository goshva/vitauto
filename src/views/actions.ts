import { stepAt } from '../domain/step-move.ts';
import { esc, icon } from './html.ts';
import { printPanel, type MarkedLine } from './chain.ts';
import { stepsPanel } from './steps.ts';
export type { MarkedLine } from './chain.ts';

export interface ActionsContext {
  role?: string;
  hiddenMarkedIds?: string[];
  view?: string;
}

export function actionsPanel(lines: MarkedLine[], ctx: ActionsContext = {}): string {
  const count = lines.length;
  const suppliers=[...new Map(lines.filter(l=>l.vendorId).map(l=>[l.vendorId!,{id:l.vendorId!,name:l.vendorName||'Поставщик'}])).values()];
  const supplierLinks=suppliers.map(s=>`<a class="selected-supplier-card" title="Карточка поставщика · ${esc(s.name)}" data-testid="selected-supplier-card" href="/directories?kind=suppliers&amp;focus=${encodeURIComponent(s.id)}#dir-${encodeURIComponent(s.id)}"><span class="order-mini">${icon('supply')}</span><span class="order-long">Карточка поставщика · </span><span class="supplier-label">${esc(s.name)}</span></a>`).join('');
  const hidden = ctx.hiddenMarkedIds?.length ?? 0;
  const excluded=new Set(ctx.hiddenMarkedIds);
  const warehouse=ctx.role==='storekeeper' && lines.some(l=>l.pending);
  const transfers=warehouse ? lines.filter(l=>!excluded.has(l.id) && l.unseenTask) : [];
  const review=transfers.length && new Set(transfers.map(l=>l.orderKey)).size===1
    ? `<button type="button" class="open-line-card" data-testid="review-transfers" data-line="${esc(transfers[0]!.id)}">Открыть задание № ${esc(transfers[0]!.position ?? '')} · Осталось просмотреть ${transfers.length}</button>` : '';
  const canReserve=(ctx.view==='sale' || (ctx.view==='all' && lines.every(l=>l.operation==='sale'))) && ['admin','manager'].includes(ctx.role??'') && count>0;
  const reserve=canReserve ? `<span class="reserve-selection" data-reserve-lines="${esc(JSON.stringify(lines.map(({id,version})=>({id,version}))))}">
    ${lines.some(l=>l.reserveNeeded)?'':'<button type="button" data-bulk-reserve="full"' + (hidden?' disabled':'')+' title="Зарезервировать"><span class="order-mini">'+icon('reserve')+'</span><span class="order-long">Зарезервировать</span></button>'}
    <button type="button" data-bulk-reserve="partial"${hidden?' disabled':''} title="Резерв с дозаказом"><span class="order-mini">${icon('reorder')}</span><span class="order-long">Резерв с дозаказом</span></button>
    <output role="status"></output></span>` : '';
  const clearHidden=(warehouse || canReserve) && hidden ? `<button type="button" hx-post="/ui/lines/select-page"
    hx-target="#lines-panel" hx-swap="outerHTML" hx-include="#lines-filter"
    hx-vals="${esc(JSON.stringify({selected:'false',ids:ctx.hiddenMarkedIds!.join(',')}))}">Снять выбор со скрытых (${hidden})</button>` : '';
  let hint = '';
  let selectedOf = 0;
  let steps = '';
  if (!count) hint = 'Отметьте строки';
  else if (new Set(lines.map(l=>l.orderKey)).size>1)
    hint = 'Выбраны разные заказы. Снимите выбор и отметьте строки одного заказа.';
  else if (hidden) hint = `Скрыто · ${hidden}` + (warehouse ? ' · № '+lines.filter(l=>excluded.has(l.id)).map(l=>l.position).join(', ') : '');
  else if (warehouse) hint = 'Выполнение перемещения подтверждается в карточке строки.';
  else if (lines.some(l=>!l.processId || !l.processStep))
    hint = 'Есть строки без процесса. Откройте карточку и назначьте маршрут или исключите эти строки.';
  else if (lines.some(l=>['closed','cancelled','refused'].includes(l.status)))
    hint = 'Выберите только строки с действующим процессом.';
  else {
    steps = stepsPanel(lines,false,ctx.role);
    if (steps && lines[0]?.activeCount && count < lines[0].activeCount) {
      selectedOf = lines[0].activeCount;
      hint = `Активных строк выбрано · ${count} из ${lines[0].activeCount}`;
    }
    if (!steps) hint = 'Для совместного действия выберите строки одного процесса на одном шаге.';
  }
  const checked = lines.filter(l=>l.checks);
  const eligible = checked.filter(l=>!l.checks!.length && !l.attachmentNeeded);
  const ready = eligible.length;
  const issuing=checked.length>0 && checked.every(l=>l.issueId);
  const purchasing=checked.some(l=>l.purchaseReady!==undefined);
  const drafting=checked.some(l=>l.draftReady!==undefined);
  const draftCount=checked.filter(l=>l.draftReady).length;
  const groups = new Map<string,MarkedLine[]>();
  if (!hidden && new Set(lines.map(l=>l.orderKey)).size===1) {
    for (const l of eligible) {
      const key=JSON.stringify([l.processId,l.processStep,l.result,!!l.intake,l.nextStep,l.receiptShipment]);
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key)!.push(l);
    }
  }
  const pick = [...groups.values()].filter(g=>g.length<count).map(g=>{
    const first=g[0]!;
    const label=first.receiptShipment?'ведомость № '+first.receiptNumber:first.issueId?'ведомость № '+first.issueNumber:first.purchaseReady?'строки для закупки':first.draftReady?'строки к ведомости':first.draftId?'передачу на K5':
      (stepAt(first.processId!,first.processStep!)?.nodes.join('+') ?? 'этот этап');
    const params={ids:lines.filter(l=>!g.includes(l)).map(l=>l.id).join(','),selected:'false'};
    return `<button type="button" class="pick-ready" data-testid="pick-ready"
      title="Оставить выбранную группу строк. Переход по ней подтверждается отдельно."
      hx-post="/ui/lines/select-page" hx-include="#lines-filter" hx-target="#lines-panel" hx-swap="outerHTML"
      hx-disabled-elt=".pick-ready, .row-mark, .page-mark" hx-vals="${esc(JSON.stringify(params))}">Оставить только ${esc(label)} (${g.length})</button>`;
  }).join('');
  if (pick) {
    selectedOf = 0;
    hint = 'Строки находятся на разных этапах. Оставьте одну группу для общего перехода.';
  }
  const needsFile = checked.length>0 && checked.every(l=>l.attachmentNeeded && !l.checks!.length);
  const reportLabel = needsFile ? 'Нужен документ · '+checked.length : issuing ? 'Строки к выдаче · '+checked.length : warehouse ? 'Задания по строкам · '+checked.length : purchasing ? 'Готовы к закупке · '+eligible.filter(l=>l.purchaseReady).length+' из '+checked.length : drafting ? 'Готовы к оформлению ведомости · '+draftCount+' из '+checked.length : 'Готовы к переходу · '+ready+' из '+checked.length;
  const concise = !needsFile && !issuing && !warehouse && !purchasing && !drafting;
  const report = checked.length ? `<details class="batch-review order-commands">
    <summary title="${esc(reportLabel)}">${concise ? `<span class="order-mini" aria-hidden="true">${icon('tasks')} ${ready}/${checked.length}</span><span class="order-long">${reportLabel}</span>` : reportLabel}</summary>
    <ul class="command-list">${checked.map((l,i)=>`<li>
      <button type="button" class="open-line-card" data-line="${esc(l.id)}">${warehouse ? '№ '+esc(l.position??'')+(excluded.has(l.id)?' (скрыта)':'') : i+1}. ${esc(l.label||l.id.slice(0,8))}</button>
      ${l.checks!.length ? `<span class="blocked">${esc(l.checks!.join(' '))}</span>`
        : l.issueId ? '<span class="ready">Ведомость № '+esc(l.issueNumber??'')+'</span>'
        : l.purchaseReady ? '<span class="ready">✓ Готова к закупке</span>'
        : l.draftReady ? '<span class="ready">✓ Готова к оформлению ведомости</span>'
        : l.attachmentNeeded ? '<span>Приложите документ для перехода.</span>' : '<span class="ready">✓ Готова к переходу</span>'}
    </li>`).join('')}</ul></details>` : '';
  return `<div data-testid="actions-panel" data-count="${count}" data-selected-ids="${esc(lines.map(l=>l.id).join(','))}" data-hidden-count="${hidden}">
    <div class="selection-tools">
      <span class="order-count" title="${selectedOf ? esc(hint) : `Выбрано ${count}`}"><span class="order-mini">${icon('check')}</span><span class="order-long">Выбрано </span><strong class="marked-count" data-testid="mark-count">${count}</strong>${selectedOf ? `<span class="order-mini" aria-hidden="true">/${selectedOf}</span>` : ''}</span>
      ${review} ${report} ${pick} ${clearHidden}
      ${reserve}
      ${supplierLinks}
      ${steps}
      <span class="hint" role="status" data-testid="actions-hint">${selectedOf ? `<span class="order-long">${esc(hint)}</span>` : esc(hint)}</span>
      ${hidden ? `<a data-testid="reveal-selection" href="/lines?view=${ctx.view==='purchase'?'purchases':ctx.view==='all'?'all':'sales'}&amp;tasks=all&amp;marked=true">Показать</a>` : ''}
      ${count ? `<button type="button" class="selection-clear" data-testid="unmark-all"
        hx-post="/ui/lines/unmark" hx-include="#lines-filter" hx-target="#lines-panel" hx-swap="outerHTML" title="Снять выбор"><span class="order-mini">${icon('close')}</span><span class="order-long">Снять выбор</span></button>` : ''}
      ${printPanel()}
    </div>
  </div>`;
}
