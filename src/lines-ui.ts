import {lineTypes} from './line-service-type.ts';
import {requestedOperation,viewOf} from './lines-view.ts';
import {newPurchaseButton} from './views/purchase.ts';
import { checkSelected } from './batch-review.ts';
import { orderIndex, orderBar } from './views/order-index.ts';
import { taskCounts } from './line-tasks.ts';
﻿import { Hono } from 'hono';
import type { Context } from 'hono';
import { roleOf, userIdOf } from './auth.ts';
import { clearSelection, selectedLinesOf } from './selection.ts';
import { layout, icon } from './views/html.ts';
import { canonTableHtml } from './views/canon-lines.ts';
export type { FilterValues } from './views/filters.ts';
import { actionsPanel, type ActionsContext, type MarkedLine } from './views/actions.ts';
import { filterChips, filtersPanel, type FilterValues } from './views/filters.ts';
import { filterCount, filtersOf, validQueue, type LineFilters } from './lines-filters.ts';
import { processLoad } from './process-load.ts';
import { queueFilter } from './process-filter.ts';
import { STATUSES } from './domain/status.ts';
import { canonLoadRows } from './lines-query.ts';

// Экраны АРМ на HTMX: /lines отдаёт экран (браузер, text/html) и данные (JSON) с одного адреса — дублирования маршрутов нет.
// Действия вынесены под /ui/lines/* (нет JSON-двойника; POST /lines/transition занят JSON-версией).
export const linesUi = new Hono();

/** Клиент просит HTML? HTMX всегда добавляет `HX-Request`. */
export function wantsHtml(c: Context): boolean {
  if (c.req.header('hx-request')) return true;
  return (c.req.header('accept') ?? '').includes('text/html');
}

/** Отмеченные строки (выбор лица) для панели действий, счётчика и проверки состава (E2/E3). */

/** Кто действует (для обработчиков маршрутов). */

/** Панель действий — отдельным блоком: её же отдают обработчики действий. */
export function actionsBlock(marked: MarkedLine[], ctx: ActionsContext = {}): string {
  return `<div data-testid="actions-block">${actionsPanel(marked, ctx)}</div>`;
}

/**
 * ОБЛАСТЬ СПИСКА: панель действий, переключатель раздела, отбор и таблица — ОДНИМ БЛОКОМ.
 *
 * ПОЧЕМУ ОДНИМ. Панель действий стоит выше строки отбора, таблица — ниже, но обновляться они
 * должны ВМЕСТЕ: отметил строку — появились кнопки, сменил отбор — пересчитался список.
 *
 * Сначала я связал их `hx-swap-oob` — и получил ДВЕ панели действий на экране: HTMX брал
 * первый элемент ответа как содержимое цели. Общий блок решает это без хитростей; плата —
 * панель отбора перерисовывается при каждом изменении, и её значения приходят С СЕРВЕРА.
 */
export async function linesPanel(operation: string, filters: FilterValues, /**
   * Роль: по ней таблица решает, какие колонки показывать.
   *
   * БЕЗ ЗНАЧЕНИЯ ПО УМОЛЧАНИЮ, И ЭТО ГЛАВНОЕ ЗДЕСЬ. Сначала стояло `role = 'admin'` — и
   * это была ловушка: забыл передать, компилятор молчит, а таблица показывает ВСЁ. То есть
   * умолчание означало не «безопасно», а «показать всё» — ровно то, чего быть не должно.
   *
   * Так и вышло: роль донесли до четырёх вызовов из шести, а два забыли. Страница рисовала
   * таблицу без цен, а HTMX-фрагмент после отметки строки приходил С ценами — таблица
   * менялась на глазах.
   *
   * Теперь забыть нельзя: TypeScript назовёт каждое место.
   */
  role: string,
  /** Действующее лицо: выбор строки принадлежит лицу/сеансу (E2/E3), а не глобальной отметке. */
  actorId: string,
  note?: string,
): Promise<string> {
  if (filters.mode==='orders') return orderIndex(operation,filters,role);
  const supportsTasks = ['admin','storekeeper','mechanic','manager'].includes(role);
  // Ссылки из карточек документов с готовым отбором открывают нужный заказ независимо от роли.
  const taskRole = supportsTasks
    ? filters.tasks === 'all' ? undefined
      : filters.tasks && filters.tasks !== 'mine' ? filters.tasks
        : role
    : undefined;
  const mine = taskRole !== undefined;
  filters = { ...filters, tasks:(taskRole ?? 'all') as FilterValues['tasks'] };
  const queue=filters.queue ? (await processLoad()).filter(queueFilter(filters.queue).matches) : undefined;
  const queueIds=queue?.map(l=>l.id);
  const limit = queue ? Math.max(1,queue.length) : mine || filters.number ? 500 : 100;
  const baseQueue=!mine && Object.keys(filters).every(k=>['queue','status','tasks'].includes(k));
  const scoped=baseQueue ? queue?.filter(l=>!filters.status || l.status===filters.status) : undefined;
  const queueCounts=scoped && {sale:scoped.filter(l=>l.operation==='sale').length,
    purchase:scoped.filter(l=>l.operation==='purchase').length};
  const [rows, saved, counts, categories] = await Promise.all([
    canonLoadRows(operation, filters, limit, actorId, taskRole,queueIds),
    selectedLinesOf(actorId,filters.orderKey), queueCounts ?? (taskRole && !queue ? taskCounts(taskRole) : null),
    ['admin','manager'].includes(role) ? lineTypes() : [],
  ]);
  const visibleIds = new Set(rows.map(r=>String(r.id)));
  // При частичном пересечении сохраняем предупреждение о скрытых строках.
  const marked = queue && !saved.some(l=>visibleIds.has(l.id)) ? [] : saved;
  await Promise.all([checkSelected(marked,role),checkSelected(rows as unknown as MarkedLine[],role,true)]);
  const other = operation === 'sale' ? 'purchase' : 'sale';
  const foundElsewhere = operation!=='all' && !rows.length && (filters.clientNumber || filters.number)
    && (await canonLoadRows(other,filters,1,actorId,taskRole,queueIds)).length > 0;
  const otherView = other === 'sale' ? 'sales' : 'purchases';
  const otherLink = new URLSearchParams({view:otherView});
  for (const [k,v] of Object.entries(filters)) if (v != null) otherLink.set(k,String(v));
  const markedIds = new Set(marked.map((m) => m.id));
  const hiddenMarkedIds = marked.filter((m) => !visibleIds.has(m.id)).map((m) => m.id);
  const active = filterCount({ ...filters, view: viewOf(operation) } as Record<string, unknown> as LineFilters);

  return `<div id="lines-panel" data-testid="lines-panel" data-rows="${rows.length}"
      data-marked-count="${marked.length}" data-hidden-marked="${hiddenMarkedIds.length}"
      data-marked-ids="${escAttr(markedIds.size ? [...markedIds].join(',') : '')}">
  <div class="sheet-toolbar order-toolbar">
  ${await orderBar(operation,filters)}
  ${filters.orderKey && ['manager','admin','storekeeper'].includes(role)?`<a class="order-operations" href="/order-actions?key=${filters.orderKey}" title="Операции по заказу · склад, оплаты и возвраты" aria-label="Операции по заказу · склад, оплаты и возвраты">${icon('orders')}</a>`:''}
    <div class="sheet-view-filters">
    <form class="filter" data-testid="view-filter"${filters.orderKey?' hidden style="display:none"':''}>
    <label><input type="radio" name="view" value="all" data-testid="view-all"
      ${operation === 'all' ? 'checked' : ''}
      hx-get="/ui/lines/panel" hx-include="#lines-filter" hx-vals='{"rememberView":"1","view":"all"}' hx-target="#lines-panel" hx-swap="outerHTML"> Все${counts ? ' · '+(counts.sale+counts.purchase) : ''}</label>
    <label><input type="radio" name="view" value="sales" data-testid="view-sales"
      ${operation === 'sale' ? 'checked' : ''}
      hx-get="/ui/lines/panel" hx-include="#lines-filter" hx-vals='{"rememberView":"1","view":"sales"}' hx-target="#lines-panel" hx-swap="outerHTML"> Продажи${counts ? ' · '+counts.sale : ''}</label>
    <label><input type="radio" name="view" value="purchases" data-testid="view-purchases"
      ${operation === 'purchase' ? 'checked' : ''}
      hx-get="/ui/lines/panel" hx-include="#lines-filter" hx-vals='{"rememberView":"1","view":"purchases"}' hx-target="#lines-panel" hx-swap="outerHTML"> Закупки${counts ? ' · '+counts.purchase : ''}</label>
    </form>
    ${filtersPanel(filters, { operation, active, currentRole: role, taskRole, showTaskRoles: supportsTasks })}
    </div>
    ${actionsBlock(marked, { hiddenMarkedIds, view: operation, role })}
    ${['manager','admin'].includes(role) ? newPurchaseButton(marked.length!==1)+'<div id="purchase-panel"></div>' : ''}
  </div>
  ${note ? `<p class="hint-partial transition-notice" role="status" title="${escAttr(note)}">${escAttr(note)}</p>` : ''}
  ${filterChips(filters, viewOf(operation))}
  ${mine && !rows.length && !active ? '<p class="hint" role="status">Для вашей роли в этом разделе нет открытых задач.</p>' : ''}
  ${rows.length === 0 && active > 0
    ? `<p class="hint" data-testid="lines-filtered-empty">
         ${foundElsewhere
           ? `${operation === 'purchase' && other === 'sale'
               ? 'Заказ поставщику связан с исходной строкой заказа клиента и отображается как движение этой позиции; отдельная строка закупки не создаётся. '
               : 'В этом разделе совпадений нет. '}
             <a data-testid="other-view-match" href="/lines?${escAttr(otherLink.toString())}">Открыть найденное в разделе «${other === 'sale' ? 'Продажи' : 'Закупки'}»</a>${operation === 'purchase' && other === 'sale'
               ? ' или <a href="/supply?filter=all">проверить все позиции в рабочем месте «Снабжение»</a>'
               : ''}.
           `
           : 'Под заданный отбор не подходит ни одна строка.'}
         <a href="/lines?view=${viewOf(operation)}&amp;tasks=${filters.tasks}">Сбросить отбор</a>.
       </p>`
    : ''}
  ${canonTableHtml(rows.map((r) => r as unknown as Record<string, unknown>), { categories, hasSelection:marked.length>0, view: viewOf(operation), role, actorId, tasks:mine, statuses: [...STATUSES], signedOriginal: false })}
</div>`;
}

/** XML-экранирование атрибута (состав выбора в data-атрибуте). */
const escAttr = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Значения отбора из тела POST-формы (действующие операции должны их сохранять, E1/E5). */
export function filtersOfBody(form: Record<string, unknown>): FilterValues {
  const out: Record<string, unknown> = {};
  if (validQueue(form.queue)) out.queue=form.queue;
  if (typeof form.orderKey==='string' && /^[a-f0-9]{32}$/.test(form.orderKey)) {
    out.orderKey=form.orderKey;
  }
  if (form.tasks === 'mine' || form.tasks === 'all' || ['admin','manager','mechanic','storekeeper'].includes(String(form.tasks))) out.tasks = form.tasks as FilterValues['tasks'];
  for (const k of ['status', 'number', 'name', 'article', 'clientNumber', 'customer', 'supplier',
    'urgency', 'base', 'plate', 'comment', 'dateFrom', 'dateTo', 'marked'] as const) {
    const v = form[k];
    if (typeof v === 'string' && v !== '') out[k] = v;
  }
  if (typeof form.qtyFrom === 'string' && form.qtyFrom !== '' && Number.isFinite(Number(form.qtyFrom))) out.qtyFrom = Number(form.qtyFrom);
  if (typeof form.qtyTo === 'string' && form.qtyTo !== '' && Number.isFinite(Number(form.qtyTo))) out.qtyTo = Number(form.qtyTo);
  return out as FilterValues;
}

/** Страница целиком: панель вставки и область списка. */
async function linesPage(operation: string, filters: FilterValues, role: string, actorId: string): Promise<string> {
  // Просмотр заказа или очереди не должен сбрасывать выбор до явной отметки.
  if (!filters.orderKey && !filters.queue) await clearSelection(actorId);
  return layout({
    active: filters.mode==='orders'?'orders':'lines',
    title: filters.mode==='orders'?'Заказы':'АРМ',
    documentTitle: filters.mode==='orders'?'Заказы':'Автоматическое рабочее место',
    testId: 'page-lines',
    body: await linesPanel(operation, filters, role, actorId) + `
      ${['admin','manager'].includes(role) ? `<dialog id="offer-dialog" class="modal" aria-labelledby="offer-title">
        <form>
          <header><h2 id="offer-title">Добавить предложение поставщика</h2>
            <button type="button" data-dismiss aria-label="Закрыть">×</button></header>
          <strong data-part></strong>
          <label>Поиск поставщика<input type="search" name="search" placeholder="Название или ИНН" autocomplete="off"></label>
          <label>Поставщик<select name="supplierId" required></select></label>
          <div class="offer-values">
            <label>Цена за единицу, ₽<input name="price" inputmode="decimal" placeholder="0,00" required maxlength="16"></label>
            <label>Срок поставки, дней<input name="days" type="number" min="0" max="9999" step="1" required placeholder="0 — сегодня"></label>
          </div>
          <small>Предложение будет доступно для этой детали во всех заказах. В текущей строке изменятся поставщик и закупочная цена. Заказ поставщику оформляется отдельно.</small>
          <div role="alert"></div>
          <footer><button type="button" data-dismiss>Отмена</button><button type="submit" class="primary">Сохранить и выбрать</button></footer>
        </form></dialog>` : ''}
      <dialog id="line-warning" class="modal" data-actor="${escAttr(actorId)}"
        aria-labelledby="warning-title" aria-describedby="warning-effect warning-context">
        <header><h2 id="warning-title"></h2>
          <button type="button" class="dialog-close" aria-label="Закрыть" data-choice="close">×</button></header>
        <p id="warning-item" hidden></p>
        <table aria-labelledby="warning-title">
          <thead><tr><th scope="col">Параметр</th><th scope="col">Было</th><th scope="col">Станет</th></tr></thead>
          <tbody></tbody>
        </table>
        <p id="warning-effect"></p>
        <p id="warning-context" class="hint"></p>
        <label><input type="checkbox" name="mute"> Больше не предупреждать</label>
        <small>Только для этого действия в данном браузере. Вернуть предупреждения можно в меню пользователя.</small>
        <footer><button type="button" autofocus data-choice="cancel">Отмена</button>
          <button type="button" class="modal-primary" data-choice="apply">Подтвердить</button></footer>
      </dialog>
      <dialog id="line-card" closedby="any" aria-labelledby="line-card-title"><header>
      <template id="car-bind-icon">${icon('fleet')}</template>
      <div class="card-heading"><h2 id="line-card-title">Карточка строки</h2><div class="card-item"></div></div>
      <div class="card-actions" role="group" aria-label="Действия со строкой">
        <button type="button" class="card-parts-toggle" aria-expanded="false" aria-controls="card-parts" hidden></button>
        <button type="button" data-copy-card hidden>Скопировать ссылку</button>
        <span class="card-goal"></span>
        <button type="button" class="dialog-close" data-card-close aria-label="Закрыть" title="Закрыть">×</button>
      </div></header>
      <dialog id="card-parts" aria-labelledby="card-parts-title">
        <h3 id="card-parts-title">Состав заказа</h3>
        <p role="status"></p>
        <div class="parts-list" tabindex="0" role="region" aria-labelledby="card-parts-title">
          <table hidden><thead><tr><th>№ п/п</th><th>Наименование</th><th>Артикул</th><th>Кол-во</th></tr></thead><tbody></tbody></table>
          <div class="parts-end" aria-hidden="true"></div>
        </div>
      </dialog>
      <p role="status" class="card-message"></p><section class="card-comparison" aria-label="Сопоставление детали" hidden></section><section class="card-reserve" aria-label="Резерв"></section><section class="card-returns" aria-label="Возвраты" hidden></section><section data-card-process aria-label="Движение по процессу" hidden></section><div class="card-fields"></div></dialog>`,
  });
}



// --- GET /lines/panel — фрагмент (обновление списка и фильтра) -------------------------
//
// Один адрес и для смены раздела, и для отбора: два адреса разошлись бы, и отбор
// терялся бы при переключении «Продажи / Закупки».
//
// Разбор строки запроса живёт в `lines-filters.ts` — рядом с правилами отбора, а не
// в этом файле: он тоже часть контракта фильтра.
linesUi.get('/ui/lines/panel', async (c) => {
  const op = requestedOperation(c);
  const actor=userIdOf(c) ?? '00000000-0000-0000-0000-000000000001';
  const filters=filtersOf(c.req.query()) as FilterValues;
  if (!filters.orderKey && !filters.queue) await clearSelection(actor);
  return c.html(await linesPanel(op, filters, roleOf(c), actor));
});

// Обработчики POST-действий (отметка, снятие, шаги, переход по отмеченным) выделены в
// lines-ui-handlers.ts по лимиту размера. Регистрируются на том же экземпляре linesUi.
await import('./lines-ui-handlers.ts').then((m) => m.registerLinesUiActions(linesUi));

export { linesPage, wantsHtml as htmlRequested };
