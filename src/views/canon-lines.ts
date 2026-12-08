// GATE H — рендерер канонической таблицы 58 (OD-ARM-01/05/06/08, H.1-H.6).
// Заголовки/порядок/группы — из реестра (spec/canon/columns.json). Никаких 59 колонок: «Поставка» живёт ВНУТРИ ячейки delivery_term (offer-select).
// Рендерер не содержит бизнес-логики: только проекция (canon-projection) + политика (cell-policy) + атрибуты диагностики (H.6, без значений в атрибутах).
import { CANON_COLUMNS } from '../domain/canon-columns.ts';
import { projectCanonLine } from '../domain/canon-projection.ts';
import { effectiveCell } from '../domain/cell-policy.ts';

export interface CanonRowInput { id: string; [k: string]: unknown; }
export interface CanonViewOptions { view: 'sales' | 'purchases'; role: string; statuses: string[]; signedOriginal?: boolean; }

const esc = (v: unknown): string => v == null ? '' : String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stateClass: Record<string, string> = { VALUE: 'ec-editable', NULL_VALUE: 'ec-null', ZERO_VALUE: 'ec-zero', RESTRICTED_VALUE: 'ec-restricted', SOURCE_NOT_IMPLEMENTED: 'ec-unavailable', SOURCE_UNAVAILABLE: 'ec-unavailable' };

// Статус-строка по 15 канон-статусам (H: подписи/причины — не только цвет)
const policyTitle = (state: string, _hint: string): string => state === 'VISIBLE_EDITABLE' ? 'редактируется (доказанный write path)' : state === 'VISIBLE_READONLY' ? 'только чтение' : state === 'VISIBLE_RESTRICTED' ? 'значение закрыто серверной границей' : state === 'ACTION_REQUIRED' ? 'требуется операция (кнопка/документ)' : 'источник не подключён';

// offer-select внутри ячейки delivery_term (не 59-я колонка), переиспользует контракт /ui/lines/{id}/offer
const offerCellHtml = (rowId: string, offers: unknown[] | null): string => {
  if (!offers || offers.length === 0) return '<td class="c-offer ec-unavailable" data-column-id="delivery_term"><span class="empty">—</span></td>';
  if (offers.length === 1) { const o = offers[0] as any; return `<td class="c-offer" data-column-id="delivery_term"><span class="offer-one">${esc(o?.supplier)} · ${esc(o?.price)} ₽ · ${esc(o?.days ?? null)}</span></td>`; }
  const opts = offers.map((o: any) => `<option value="${esc(o?.id)}">${esc(o?.supplier)} · ${esc(o?.price)} ₽ · ${esc(o?.days ?? null)}</option>`).join('');
  return `<td class="c-offer" data-column-id="delivery_term"><select data-testid="offer-${esc(rowId)}" hx-post="/ui/lines/${esc(rowId)}/offer" hx-include="this" hx-target="#lines-panel" hx-swap="outerHTML" name="offerId"><option value="">— выберите —</option>${opts}</select></td>`;
};

export const canonTableHtml = (rows: any[], opts: CanonViewOptions): string => {
  // групповой заголовок (H.2/H.4): канон-группы, sticky-шапка, закреплённые первые колонки классом
  const groups: string[] = [];
  CANON_COLUMNS.forEach((c) => { if (!groups.includes(c.group)) groups.push(c.group); });
  const groupHead = groups.map((g) => `<th class="c-group" colspan="1">${esc(g)}</th>`).join('');
  const ths = CANON_COLUMNS.map((c) => `<th class="c-col c-${c.id}" data-column-id="${c.id}" data-order="${c.order}">${esc(c.title)}</th>`).join('\n      ');
  const tbody = rows.map((r) => {
    const line = projectCanonLine(r, opts.role);
    const tds = line.cells.map((cell) => {
      // доставка-ячейка: offer-select (канон-колонка, не дополнительная)
      if (cell.id === 'delivery_term') return offerCellHtml(line.id, (r as any).offers ?? null);
      const pol = effectiveCell({ role: opts.role, actorId: 'admin', columnId: cell.id, status: '', authorId: null, signedOriginal: opts.signedOriginal ?? false, lineClosed: false, documentRegistered: false, operation: cell.state === 'VALUE' ? 'direct_edit' : 'read' });
      // H.6: диагностические атрибуты БЕЗ закрытых значений (RESTRICTED не отдаёт value ни в текст, ни в атрибут)
      const dataVal = pol.state === 'VISIBLE_EDITABLE' ? ` data-cell-policy="VISIBLE_EDITABLE"` : '';
      const content = cell.state === 'RESTRICTED_VALUE' ? '<span class="restricted">закрыто</span>' : cell.state === 'SOURCE_NOT_IMPLEMENTED' ? '<span class="unavailable">источник не подключён</span>' : cell.state === 'SOURCE_UNAVAILABLE' ? '<span class="unavailable">недоступно</span>' : cell.state === 'NULL_VALUE' ? '<span class="empty">—</span>' : cell.state === 'ZERO_VALUE' ? String(cell.value) : esc(cell.value);
      return `<td class="c-${cell.id} ${stateClass[cell.state] ?? ''}" data-column-id="${cell.id}" data-row-id="${esc(line.id)}" data-source-state="${cell.state}"${dataVal} title="${esc(policyTitle(pol.state, cell.policyHint))}">${content}</td>`;
    }).join('\n      ');
    return `<tr class="line-row" data-row-id="${esc(line.id)}" data-testid="row-${esc(line.id)}">\n      ${tds}\n    </tr>`;
  }).join('\n    ');
  return `<table class="lines canon-lines" data-testid="lines-table" data-view="${opts.view}" data-role="${opts.role}" data-canon="58" data-canon-version="od-arm-2026-12-08.ui02">
  <thead>
    <tr class="c-groups">${groupHead}</tr>
    <tr>${ths}</tr>
  </thead>
  <tbody id="lines-body" data-testid="lines-body">
    ${tbody}
  </tbody>
</table>`;
};