import { esc } from './html.ts';
import { queueFilter } from '../process-filter.ts';
import { icon } from './icons.ts';
import { STATUS_TITLES } from '../domain/status.ts';
import { roleTitle } from '../domain/roles.ts';

// Панель отбора по КАЖДОМУ полю (ФТ v2 п. 14).
//
// «Панель отбора по каждому полю сверху» — значит сверху и на всех полях списка,
// а не на трёх избранных. Оператор ищет по тому, что у него на бумаге: номер
// заказа, гос. номер, «база», комментарий. Если поля в панели нет, он идёт
// просматривать список глазами.
//
// При каждой подмене панели восстанавливаем из запроса режим задач и значения полей.

export interface FilterValues {
  queue?: string;
  orderKey?: string;
  mode?: string;
  page?: string;
  tasks?: 'mine' | 'all' | 'admin' | 'manager' | 'mechanic' | 'storekeeper';
  status?: string;
  number?: string;
  name?: string;
  article?: string;
  clientNumber?: string;
  customer?: string;
  supplier?: string;
  urgency?: string;
  base?: string;
  plate?: string;
  comment?: string;
  dateFrom?: string;
  dateTo?: string;
  qtyFrom?: number;
  qtyTo?: number;
  marked?: string;
}

/** Поля панели: имя, подпись, ширина. Порядок — как в реестре заказчика. */
const FIELDS: { name: keyof FilterValues; label: string; wide?: boolean }[] = [
  { name: 'number', label: '№' },
  { name: 'clientNumber', label: 'Заказ клиента' },
  { name: 'name', label: 'Наименование', wide: true },
  { name: 'article', label: 'Артикул' },
  { name: 'customer', label: 'Заказчик' },
  { name: 'supplier', label: 'Поставщик' },
  { name: 'base', label: 'База' },
  { name: 'plate', label: 'Гос. номер' },
  { name: 'urgency', label: 'Срочно' },
  { name: 'qtyFrom', label: 'Кол-во от' },
  { name: 'qtyTo', label: 'Кол-во до' },
  { name: 'dateFrom', label: 'Дата с' },
  { name: 'dateTo', label: 'Дата по' },
  { name: 'comment', label: 'Комментарий', wide: true },
];

export function filterChips(v: FilterValues, view: string): string {
  const fields: { name: keyof FilterValues; label: string }[] = [
    { name: 'queue', label: 'Процесс' }, { name: 'status', label: 'Состояние' }, { name: 'marked', label: 'Отметка' }, ...FIELDS,
  ];
  const applied = fields.filter(f => v[f.name] !== undefined && v[f.name] !== '');
  if (!applied.length) return '';
  const query = new URLSearchParams({ view });
  if (v.orderKey) query.set('orderKey',v.orderKey);
  if (v.tasks) query.set('tasks', v.tasks);
  for (const { name } of applied) query.set(name, String(v[name]));
  const chips = applied.map(({ name, label }) => {
    const remaining = new URLSearchParams(query);
    remaining.delete(name);
    const value = String(v[name]);
    let display = value;
    if (name==='queue') display=queueFilter(value).name;
    if (name === 'status') display = STATUS_TITLES[value as keyof typeof STATUS_TITLES] ?? value;
    if (name === 'marked') display = value === 'true' ? 'отмеченные' : 'без отметки';
    const title = esc(`${label}: ${display}`);
    const params = esc(remaining.toString());
    return `<a class="filter-chip" href="/lines?${params}" hx-get="/ui/lines/panel?${params}"
      hx-target="#lines-panel" hx-swap="outerHTML" aria-label="Снять фильтр — ${title}">${title}<b aria-hidden="true">×</b></a>`;
  });
  return `<nav class="filter-chips" aria-label="Применённые фильтры">${chips.join('')}</nav>`;
}

export function filtersPanel(v: FilterValues, options: {
  operation: string;
  /** Сколько условий задано — показываем, чтобы «пустой список» не выглядел поломкой. */
  active: number;
  currentRole?: string;
  taskRole?: string;
  showTaskRoles?: boolean;
}): string {
  const inputs = FIELDS.map((f) => {
    const value = v[f.name];
    const type = f.name === 'dateFrom' || f.name === 'dateTo' ? 'date'
      : f.name === 'qtyFrom' || f.name === 'qtyTo' ? 'number' : 'text';
    return `<label class="f${f.wide ? ' wide' : ''}">
        <span>${esc(f.label)}</span>
        <input type="${type}" name="${f.name}" data-testid="filter-${f.name}"
               value="${esc(value ?? '')}"${
      f.name === 'qtyFrom' || f.name === 'qtyTo' ? ' step="any"' : ''}>
      </label>`;
  }).join('\n      ');

  const statuses = Object.entries(STATUS_TITLES)
    .map(([code, title]) => `<option value="${esc(code)}"${
      v.status === code ? ' selected' : ''}>${esc(title)}</option>`).join('\n        ');

  return `<form id="lines-filter" class="filters" data-testid="filters-panel"
      hx-get="/ui/lines/panel" hx-target="#lines-panel" hx-swap="outerHTML"
      hx-trigger="submit, change from:#task-role">
    ${v.orderKey ? `<input type="hidden" name="orderKey" value="${esc(v.orderKey)}">` : ''}
    ${v.queue ? `<input type="hidden" name="queue" value="${esc(v.queue)}">` : ''}
    <input type="hidden" name="view" value="${options.operation === 'purchase' ? 'purchases' : 'sales'}">

    <details class="order-filters">
    <summary title="Фильтры">${icon('filter')} <span class="order-long">Фильтры</span>${options.active ? ` · ${options.active}` : ''}</summary>
    <div class="filter-popup">
    <div class="filters-row">
      <label class="f">
        <span>Состояние</span>
        <select name="status" data-testid="filter-status">
          <option value="">все</option>
          ${statuses}
        </select>
      </label>
      <label class="f">
        <span>Отметка</span>
        <select name="marked" data-testid="filter-marked">
          <option value="">все</option>
          <option value="true"${v.marked === 'true' ? ' selected' : ''}>только отмеченные</option>
          <option value="false"${v.marked === 'false' ? ' selected' : ''}>без отметки</option>
        </select>
      </label>
      ${inputs}
    </div>

    <div class="filters-actions">
      <button type="submit" data-testid="filters-apply">Применить</button>
      <a href="/lines?view=${options.operation === 'purchase' ? 'purchases' : 'sales'}&amp;tasks=${v.tasks ?? 'all'}${v.orderKey?'&amp;orderKey='+esc(v.orderKey):''}" data-testid="filters-reset">Сбросить все</a>
      <span class="hint" data-testid="filters-active">${
        options.active === 0 ? 'Отбор не задан' : `Условий: ${options.active}`}</span>
    </div>
    </div></details>
    ${options.showTaskRoles && options.currentRole ? `<label class="task-role-filter" data-testid="task-role-filter">
      <select id="task-role" name="tasks" data-testid="task-role-select" title="Задачи по роли" aria-label="Задачи по роли"
      >
        <option value="${esc(options.currentRole)}"${options.taskRole === options.currentRole ? ' selected' : ''}>Мои задачи · ${esc(roleTitle(options.currentRole))}</option>
        ${(['admin','manager','storekeeper','mechanic'] as const).filter(r=>r!==options.currentRole).map(r=>`<option value="${r}"${options.taskRole===r?' selected':''}>${esc(roleTitle(r))} · требуется действие</option>`).join('')}
        <option value="all"${!options.taskRole?' selected':''}>Все строки</option>
      </select>
    </label>` : ''}
  </form>`;
}
