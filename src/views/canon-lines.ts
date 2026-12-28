import {canEditLineType,type LineType} from '../line-service-type.ts';
import { canPlanShipment } from '../domain/shipment-plan.ts';
import { routePercent } from '../domain/route-progress.ts';
import { processById } from '../domain/process-map.ts';
import { inlineCatalog } from './inline-catalog.ts';
import { createHash } from 'node:crypto';
import { displayValue } from './cell-value.ts';
import { statusTitle } from '../domain/status.ts';
import { daysLabel, type SupplyOffer } from './lines.ts';
// GATE H — рендерер канонической таблицы 58 (OD-ARM-01/05/06/08, H.1-H.6).
// Заголовки/порядок/группы данных — из spec/canon/columns.json. Служебная кнопка карточки не входит в реестр полей.
// Рендерер не содержит бизнес-логики: только проекция (canon-projection) + политика (cell-policy) + атрибуты диагностики (H.6, без значений в атрибутах).
import { CANON_COLUMNS } from '../domain/canon-columns.ts';
import { projectCanonLine } from '../domain/canon-projection.ts';
import { pricingCells, pricingTitles, canPrice } from '../domain/line-pricing.ts';
import { effectiveCell } from '../domain/cell-policy.ts';
import { finalLine } from '../domain/final-line.ts';
import { manualLineField } from '../domain/manual-line-fields.ts';

export interface CanonRowInput { id: string; [k: string]: unknown; }
export interface CanonViewOptions {
  categories?: LineType[];
  hasSelection?: boolean; tasks?: boolean; view: 'sales' | 'purchases' | 'all'; role: string; actorId?: string | null; statuses: string[]; signedOriginal?: boolean; }

const esc = (v: unknown): string => v == null ? '' : String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stateClass: Record<string, string> = { VALUE: 'ec-editable', NULL_VALUE: 'ec-null', ZERO_VALUE: 'ec-zero', RESTRICTED_VALUE: 'ec-restricted', SOURCE_NOT_IMPLEMENTED: 'ec-unavailable', SOURCE_UNAVAILABLE: 'ec-unavailable' };

// Статус-строка по 15 канон-статусам (H: подписи/причины — не только цвет)
const policyTitle = (state: string, _hint: string): string => state === 'VISIBLE_EDITABLE' ? 'редактируется (доказанный write path)' : state === 'VISIBLE_READONLY' ? 'только чтение' : state === 'VISIBLE_RESTRICTED' ? 'значение закрыто серверной границей' : state === 'ACTION_REQUIRED' ? 'требуется операция (кнопка/документ)' : 'источник не подключён';

// offer-select внутри ячейки delivery_term (не 59-я колонка), переиспользует контракт /ui/lines/{id}/offer
const offerCellHtml = (rowId: string, offers: SupplyOffer[], chosen: unknown, add=''): string => {
  const label = (o: SupplyOffer) => [esc(o.supplier), o.price == null ? null : esc(o.price)+' ₽', daysLabel(o.days)]
    .filter(Boolean).join(' · ');
  if (!offers.length) return `<td class="c-offer" data-column-id="delivery_term">
    <div class="offer-empty">
      <details>
        <summary>Предложения поставщиков отсутствуют</summary>
        <div>Срок поставки определится после выбора предложения.</div>
      </details>
      ${add}
    </div>
  </td>`;
  if (offers.length === 1) return `<td class="c-offer" data-column-id="delivery_term" data-testid="offer-single-${esc(rowId)}"><span class="offer-one">${label(offers[0]!)}</span>${add}</td>`;
  const opts = offers.map(o => `<option value="${esc(o.id)}"${o.id === chosen ? ' selected' : ''}>${label(o)}</option>`).join('');
  return `<td class="c-offer" data-column-id="delivery_term"><select aria-label="Предложение поставщика" data-testid="offer-${esc(rowId)}" hx-post="/ui/lines/${esc(rowId)}/offer" hx-include="#lines-filter" hx-target="#lines-panel" hx-swap="outerHTML" name="offerId"><option value="" disabled${offers.some(o => o.id === chosen) ? '' : ' selected'}>— выберите —</option>${opts}</select>${add}</td>`;
};

// E1: флажок выбора строки — в СУЩЕСТВУЮЩЕЙ канон-колонке cell_select (НЕ 59-я). hx-include
// сохраняет действующий отбор (E5); нативный checkbox даёт Tab/Space/Enter (E1 «клавиатура»).
function readinessAttrs(checks?:string[],readyLabel='Готова к переходу') {
  if (!checks) return '';
  const blocked=checks.length>0;
  const title=esc(blocked?checks.join(' '):readyLabel);
  return ` data-ready="${!blocked}" title="${title}" aria-description="${title}"`;
}

function routeProgress(processId?:string, step?:number) {
  const total = processId && processById(processId)?.steps.length;
  if (!total || !step || step<1 || step>total) return '';
  // Доля пройденных переходов между стартом и финишем.
  const percent = Math.round(routePercent(processId,step));
  const label = `Шаг ${step} из ${total} · пройдено ${percent}% маршрута`;
  return `<span class="row-progress" role="progressbar" aria-label="Ход процесса" aria-valuenow="${percent}"
    aria-valuetext="${label}" title="${label}" style="--step-height:${percent}%"></span>`;
}

const markCellHtml = (lineId: string, marked: boolean, checks:string[]|undefined, indicator:string,finished:boolean,readyLabel?:string): string => {
  if (finished) return `<td class="c-cell-select" data-column-id="cell_select" data-row-id="${esc(lineId)}" title="Процесс завершён">
    <input type="checkbox" class="row-mark row-final" data-testid="mark-canon-${esc(lineId)}" data-row-id="${esc(lineId)}" disabled aria-label="Процесс завершён">${indicator}</td>`;
  const checked = marked ? ' checked' : '';
  // После каждого подтверждённого изменения сервер заново рисует чекбокс и его следующее значение.
  return `<td class="c-cell-select" data-column-id="cell_select" data-row-id="${esc(lineId)}">
    <input type="checkbox" class="row-mark"${readinessAttrs(checks,readyLabel)} data-testid="mark-canon-${esc(lineId)}" data-row-id="${esc(lineId)}"${checked}
      hx-post="/ui/lines/${esc(lineId)}/toggle" hx-include="#lines-filter" hx-target="#lines-panel" hx-swap="outerHTML"
      hx-trigger="change" hx-vals='{"selected":"${marked ? 'false' : 'true'}"}' hx-disabled-elt=".row-mark, .page-mark" role="checkbox" aria-checked="${marked ? 'true' : 'false'}" aria-label="Отметить строку">
    ${indicator}
  </td>`;
};

// Один цвет на заказ. Целые RGB-каналы исключают совпадения после округления браузером.
function orderStripes() {
  const colors = new Map<string, string>();
  const used = new Set<string>();
  return (key: string, size: number) => {
    if (!key || !(Number(size) > 1)) return '';
    let color = colors.get(key);
    if (!color) {
      for (let attempt = 0; ; attempt++) {
        const bytes = createHash('sha256').update(key + ':' + attempt).digest();
        const channels = [16 + bytes[0]! % 48, 160 + bytes[1]! % 60, 65 + bytes[2]! % 95];
        // Перемешиваем тёмный, светлый и средний каналы для контраста на фоне таблицы.
        const first = channels.splice(bytes[3]! % 3, 1)[0]!;
        if (bytes[4]! % 2) channels.reverse();
        color = [first, ...channels].join(',');
        if (!used.has(color)) break;
      }
      used.add(color);
      colors.set(key, color);
    }
    return ` data-order-color="${color}" style="--order-color:rgb(${color})"`;
  };
}

function quickCard(r:CanonRowInput) {
  const name=String(r.nomenclature ?? '').trim();
  const title=name || String(r.factName ?? '').trim() || r.factArticle || 'Без наименования';
  const hint=!name ? 'Из заявки · не сопоставлено' :
    r.factArticle && r.nomenclatureArticle && r.factArticle!==r.nomenclatureArticle
      ? 'В заявке другой артикул · '+r.factArticle : r.nomenclatureArticle;
  return `<a class="open-line-card line-quick" href="/line?card=${esc(r.id)}" data-line="${esc(r.id)}"
    title="Открыть карточку строки · ${esc([title,hint].filter(Boolean).join(' · '))}"
    aria-label="Открыть карточку строки · ${esc(title)}" aria-haspopup="dialog" aria-controls="line-card" aria-expanded="false">${esc(title)}</a>`;
}

function taskCell(r: any, role: string) {
  const full = String(r.taskLabel ?? '');
  const label = full.replace(/^[A-Z]\d+[a-z]?(?: (?:→|\+) [A-Z]\d+[a-z]?)* · /, '');
  const catalog = inlineCatalog(r, role);
  const title = [full, catalog?.hint].filter(Boolean).join('\n');
  return `<td><span class="task-label" title="${esc(title)}">${esc(label)}</span>${catalog?.picker ?? ''}</td>`;
}

export const canonTableHtml = (rows: any[], opts: CanonViewOptions): string => {
  // групповой заголовок (H.2/H.4): канон-группы, sticky-шапка, закреплённые первые колонки классом
  const titles: Record<string, string> = {
    system: 'Строка', doc_flag: 'Документы', auto: 'Реквизиты', order_header: 'Заказ',
    fact: 'Данные заявки', fact_editable: 'Уточнения', nomenclature: 'Номенклатура',
    stock: 'Склад', status: 'Состояние', pricing: 'Цены', payment: 'Оплата',
    margin_locked: 'Расчёт цены', margin_open: 'Наценка', receipt: 'Поступление', comment: 'Комментарии',
  };
  // Дополнительные фактические количества в складской группе, вне исходного шаблона.
  const movements = [
    ['receivedQty','Принято, кол-во'],['shippedQty','Отгружено, кол-во'],['returnedQty','Возврат от клиента, кол-во'],
  ] as const;
  const bands: { group: string; span: number }[] = [];
  const columns = !canPrice(opts.role) ? CANON_COLUMNS : CANON_COLUMNS.flatMap(c => {
    const extra = (id:keyof typeof pricingTitles) => ({...c,id,title:pricingTitles[id]});
    if(c.id==='coefficient') return [extra('pricing_base'),extra('markup_percent'),c];
    return c.id==='extra_field_2' ? [c,extra('gross_profit')] : [c];
  });
  for (const column of columns) {
    const last = bands.at(-1);
    const width=column.id==='cell_select'?(opts.tasks ? 3 : 2):column.id==='reserve_qty'?1+movements.length:1;
    if (last?.group === column.group) last.span+=width;
    else bands.push({ group: column.group, span: width });
  }
  const groupHead = bands.map(({ group, span }) =>
    `<th class="c-group" colspan="${span}">${esc(titles[group] ?? group)}</th>`).join('');
  const columnTitle = (c: typeof CANON_COLUMNS[number]) => c.id==='coefficient' ? 'Коэффициент наценки' : c.id === 'doc_signed_original' ? 'Подпись' : c.id==='paid_status' ? 'Оплачено счетов / выставлено' : c.title;
  const choice = (id: string, label: string) =>
    `<label><input type="checkbox" value="${esc(id)}" checked> ${esc(label)}</label>`;
  const choices = columns.map(c => c.id === 'cell_select'
    ? choice(c.id, 'Выбор строк') + (opts.tasks ? choice('line_task', 'Задача') : '') + choice('line_card', 'Карточка')
    : choice(c.id, columnTitle(c)) + (c.id==='reserve_qty' ? movements.map(([key,label])=>choice(key,label)).join('') : '')).join('');
  const active = rows.filter(r=>!finalLine(r.status,r.processId,r.processStep));
  const stripeFor = orderStripes();
  const rowStripes = new Map(rows.map(row=>[row.id,stripeFor(row.orderGroup,row.orderSize)]));
  const readyGroups = new Map<string,typeof rows>();
  for (const r of active) {
    if (r.checks?.length!==0 || !r.orderGroup || !r.processId || !r.processStep) continue;
    const key=JSON.stringify([r.orderGroup,r.processId,r.processStep,r.result,!!r.intake,r.nextStep,r.receiptShipment]);
    if (!readyGroups.has(key)) readyGroups.set(key,[]);
    readyGroups.get(key)!.push(r);
  }
  const quickPick = [...readyGroups.values()].map(group=>{
    const r=group[0];
    const label=[r.internalOrderNumber || r.clientOrderNumber || r.id.slice(0,8),
      'Шаг '+r.processStep,r.receiptNumber?'Ведомость № '+r.receiptNumber:r.factArticle || r.nomenclatureArticle].filter(Boolean).join(' · ');
    const params={ids:group.map(row=>row.id).join(','),selected:'true'};
    return `<button type="button" class="pick-ready" data-testid="select-visible-ready"
      hx-post="/ui/lines/select-page" hx-include="#lines-filter" hx-target="#lines-panel" hx-swap="outerHTML"
      hx-disabled-elt=".pick-ready, .row-mark, .page-mark" hx-vals="${esc(JSON.stringify(params))}"
      title="Выбрать готовые строки в списке · ${esc(label)}">${readyGroups.size===1?'Выбрать готовые':esc(label)} (${group.length})</button>`;
  }).join('');
  const markedGroups = new Set(active.filter(row=>row.actorMarked===true).map(row=>row.orderGroup).filter(Boolean));
  const headerGroup = markedGroups.size===1 ? [...markedGroups][0] : null;
  const headerRows = headerGroup ? active.filter(row=>row.orderGroup===headerGroup) : [];
  const selectedCount = headerRows.filter(row=>row.actorMarked===true).length;
  const allSelected = headerRows.length > 0 && selectedCount === headerRows.length;
  const headerStripe = headerGroup && headerRows.length ? rowStripes.get(headerRows[0]!.id) ?? '' : '';
  const title = allSelected ? 'Снять выбор со всех активных строк этого заказа' : 'Выбрать все видимые активные строки этого заказа';
  const pageMark = `<input type="checkbox" class="page-mark" aria-label="${headerGroup ? title : 'Сначала выберите строку заказа'}"
    title="${headerGroup ? title : 'Сначала выберите строку заказа'}" ${headerGroup ? '' : 'disabled'}
    ${allSelected ? 'checked' : ''} ${selectedCount && !allSelected ? 'data-mixed' : ''}
    ${headerGroup ? `hx-post="/ui/lines/select-page" hx-trigger="change" hx-include="#lines-filter"
      hx-vals='${esc(JSON.stringify({ ids: headerRows.map(row => row.id).join(','), selected: String(!allSelected), orderScope: headerGroup }))}'
      hx-disabled-elt=".row-mark, .page-mark" hx-target="#lines-panel" hx-swap="outerHTML"` : ''}>`;
  const ths = columns.map((c) => `<th class="c-col c-${c.id}" data-column-id="${c.id}" data-order="${c.order}"${c.id==='cell_select'&&headerGroup?headerStripe:''}>${c.id === 'cell_select' ? pageMark : esc(columnTitle(c))}</th>${c.id==='reserve_qty' ? movements.map(([key,label])=>`<th scope="col" class="c-col" data-movement="${key}">${label}</th>`).join('') : ''}${c.id === 'cell_select' ? `${opts.tasks ? '<th scope="col">Задача</th>' : ''}<th scope="col">Карточка</th>` : ''}`).join('\n      ');
  const tbody = rows.map((r) => {
    const stripe = rowStripes.get(r.id) ?? '';
    const line = projectCanonLine(r, opts.role);
    const markedCell = line.cells.find((c) => c.id === 'cell_select');
    const finished=finalLine(r.status,r.processId,r.processStep);
    const isMarked = !finished && markedCell?.value === true;
    const tds = pricingCells(line.cells,opts.role,line.row).map((cell) => {
      if (cell.id === 'cell_select') return markCellHtml(line.id, isMarked, r.checks, routeProgress(r.processId,r.processStep),finished,r.result==='purchase'?'Готова к закупке':undefined) +
        (opts.tasks ? taskCell(r, opts.role) : "") + `<td>${quickCard(r)}</td>`;
      if (cell.id==='service_type' && opts.categories) {
        const name=esc(r.categoryName || 'Не выбрано');
        const attrs=`data-column-id="service_type" data-row-id="${esc(line.id)}"`;
        if (!canEditLineType(opts.role,opts.actorId,r)) return `<td ${attrs}>${name}</td>`;
        const missing=r.categoryId && !opts.categories.some(o=>o.id===r.categoryId);
        return `<td ${attrs}><select aria-label="Вид услуги" data-line-type="${esc(line.id)}" data-version="${esc(r.version)}">
          <option value="">Не выбрано</option>
          ${missing?`<option value="${esc(r.categoryId)}" disabled selected>${name} (отключён)</option>`:''}
          ${opts.categories.map(o=>`<option value="${esc(o.id)}"${r.categoryId===o.id?' selected':''}>${esc(o.name)}</option>`).join('')}
        </select></td>`;
      }
      if ((cell.id === 'shipment_date' || cell.id === 'shipment_number') && !r.shipmentDocId && cell.state === 'NULL_VALUE') {
        const date = cell.id === 'shipment_date';
        const value = date ? r.plannedShipmentDate : r.plannedShipmentNumber;
        const editable = opts.role === 'admin' && canPlanShipment(r.operation, false, r.status, r.processId, r.processStep);
        if (editable || value) {
          const label = value ? esc(displayValue(cell.id, value)) : '<span class="empty">—</span>';
          const control = editable ? `<button type="button" class="edit-grid-value" data-field="planned_${cell.id}"
            data-version="${esc(r.version)}" data-title="${esc(cell.title)}" data-status="${esc(statusTitle(r.status))}"
            data-editor="${date ? 'date' : 'text'}" data-value="${esc(value)}" aria-label="Изменить: ${esc(cell.title)}">${label}</button>` : label;
          return `<td class="c-${cell.id}" data-column-id="${cell.id}" data-row-id="${esc(line.id)}"
            data-source-state="${value ? 'VALUE' : 'NULL_VALUE'}" data-cell-policy="${editable ? 'VISIBLE_EDITABLE' : 'VISIBLE_READONLY'}"
            title="План отгрузки · ведомость ещё не сформирована">${control}</td>`;
        }
      }
      if (cell.id === 'doc_signed_original' && opts.role !== 'admin') {
        const signed = cell.value === true;
        const label = signed ? 'Подписано' : 'Не подписано';
        return `<td data-column-id="${cell.id}" data-row-id="${esc(line.id)}" data-source-state="${cell.state}" title="${label}"><input type="checkbox" disabled${signed ? ' checked' : ''} aria-label="${label}"></td>`;
      }
      if (cell.id === 'delivery_term') {
        const offers = Array.isArray(line.row.offers) ? line.row.offers : [];
        const add = r.canAddOffer && ['admin','manager'].includes(opts.role) ?
          `<button type="button" class="offer-add" data-id="${esc(line.id)}" data-version="${esc(r.version)}"
            data-part="${esc([r.nomenclatureArticle,r.nomenclature].filter(Boolean).join(' · '))}"
            aria-haspopup="dialog" aria-label="Добавить предложение поставщика" title="Добавить предложение поставщика">${offers.length?'+':'Добавить предложение поставщика'}</button>` : '';
        if (offers.length || add) return offerCellHtml(line.id,offers,line.row.chosenOffer,add);
      }
      const display = cell.id==='line_status' && cell.value ? statusTitle(String(cell.value)) : displayValue(cell.id, cell.value);
      if (cell.sourceStatus === 'DEMO') return `<td data-column-id="${cell.id}"><small class="demo-label">Демо</small> ${esc(display)}</td>`;
      if (cell.id === 'delivery_term') return offerCellHtml(line.id, [], null);
      if (cell.id === 'code_aa' && r.analogCode) return `<td data-column-id="code_aa">Внутренний: ${esc(cell.value)} · Код аналога: ${esc(r.analogCode)}</td>`;
      // E6: контекст политики по ФАКТИЧЕСКОЙ строке (реальный статус/автор/подписан оригинал/
      // закрыта/зарегистрирована) и действующее лицо из запроса. Не фабрикованные ''/null/false:
      // иначе границы закрытой строки/зарегистрированного документа не применялись на рендере.
      const status = String(r['status'] ?? '');
      const pol = effectiveCell({ role: opts.role, actorId: opts.actorId ?? null, columnId: cell.id,
        status, authorId: (r['authorId'] as string | null) ?? null,
        signedOriginal: r['signedOriginal'] === true || opts.signedOriginal === true,
        lineClosed: status === 'closed', documentRegistered: r['documentRegistered'] === true,
        operation: cell.state === 'VALUE' ? 'direct_edit' : 'read' });
      // H.6: диагностические атрибуты БЕЗ закрытых значений (RESTRICTED не отдаёт value ни в текст, ни в атрибут)
      const foreign=opts.role!=='admin' && (!opts.actorId || opts.actorId!==r.authorId);
      const field = foreign || (opts.role!=='admin' && ['closed','shipped','return'].includes(status)) ? null : manualLineField(cell.id,opts.role);
      const dataVal = foreign ? ' data-cell-policy="VISIBLE_READONLY"' : field ? ' data-cell-policy="VISIBLE_EDITABLE"' : pol.state === 'VISIBLE_EDITABLE' ? ` data-cell-policy="${pol.state}"` : '';
      const content = cell.state === 'RESTRICTED_VALUE' ? '<span class="restricted">закрыто</span>' : cell.state === 'SOURCE_NOT_IMPLEMENTED' ? '<span class="unavailable">источник не подключён</span>' : cell.state === 'SOURCE_UNAVAILABLE' ? '<span class="unavailable">недоступно</span>' : cell.state === 'NULL_VALUE' ? '<span class="empty">—</span>' : cell.state === 'ZERO_VALUE' ? String(cell.value) : esc(display);
      const label = field === 'signed_original' && cell.value != null ? (cell.value ? 'Да' : 'Нет') : content;
      const editor = field ? `<button type="button" class="edit-grid-value" data-field="${field}" data-version="${esc(r.version)}"
        data-title="${esc(cell.title)}" data-status="${esc(statusTitle(status))}"
        data-editor="${esc(cell.editor)}" data-value="${esc(display)}" aria-label="Изменить: ${esc(cell.title)}">${label}</button>` : content;
      const quantities = cell.id==='reserve_qty' ? movements.map(([key])=>
        `<td class="movement-qty" data-movement="${key}">${esc(line.row[key] ?? '—')}</td>`).join('') : '';
      return `<td class="c-${cell.id} ${stateClass[cell.state] ?? ''}" data-column-id="${cell.id}" data-row-id="${esc(line.id)}" data-source-state="${cell.state}"${dataVal} title="${field?'Редактировать':esc(policyTitle(pol.state, cell.policyHint))}">${r.toOrder && status==='new' && cell.id==='name' ? '<strong>К дозаказу</strong> ' : ''}${editor}</td>${quantities}`;
    }).join('\n      ');
    // E1: визуальное выделение отмеченной строки классом row-marked (без дополнительной канон-колонки)
    return `<tr class="line-row${isMarked ? ' row-marked' : ''}" data-row-id="${esc(line.id)}" data-testid="row-${esc(line.id)}"${stripe}>\n      ${tds}\n    </tr>`;
  }).join('\n    ');
  return `<section class="order-grid" aria-label="Реестр строк">
  <div class="grid-tools"><strong>Строк в списке · ${rows.length}</strong>
    ${opts.hasSelection || !quickPick ? '' : readyGroups.size===1 ? quickPick :
      `<details class="order-commands ready-menu"><summary>Выбрать готовые ▾</summary><div class="command-list">${quickPick}</div></details>`}
    <button type="button" class="configure-columns" aria-haspopup="dialog">Настроить столбцы</button>
    <dialog class="column-settings" aria-labelledby="column-settings-title">
      <header><h2 id="column-settings-title">Видимые столбцы</h2>
        <form method="dialog"><button class="dialog-close" aria-label="Закрыть" title="Закрыть">×</button></form></header>
      <div class="column-options">${choices}</div>
      <footer><button type="button" class="show-all-columns">Показать все</button></footer>
    </dialog>
  </div>
  <div class="grid-scroll" tabindex="0" role="region" aria-label="Таблица заказов, горизонтальная прокрутка">
  <table class="lines canon-lines" data-testid="lines-table" data-view="${opts.view}" data-role="${opts.role}" data-canon="58" data-canon-version="od-arm-2026-12-08.ui02">
  <thead>
    <tr class="c-groups">${groupHead}</tr>
    <tr>${ths}</tr>
  </thead>
  <tbody id="lines-body" data-testid="lines-body">
    ${tbody}
  </tbody>
</table></div></section>`;
};
