import { sizes,option,pagination } from './list-pages.ts';
import { esc } from './html.ts';

// Экран склада: остатки по номенклатуре и местам хранения.
//
// Остаток НЕ хранится в строке — он вычисляется из движений (`stock_balance`).
// Поэтому экран показывает три числа: приход-расход (на складе), резерв и
// свободный остаток. Разница между «на складе» и «свободно» — это и есть ответ
// на вопрос кладовщика «можно ли выдать», и показывать одно число недостаточно.

export interface StockRow {
  nomenclatureId: string;
  nomenclature: string;
  article: string | null;
  warehouse: string | null;
  zone: string | null;
  cell: string | null;
  onHand: string;
  reserved: string;
  unit?: string;
  package_quantity?: string;
}

const num = (v: string): string =>
  Number(v).toLocaleString('ru-RU', { maximumFractionDigits: 3 });

/** Свободно = на складе минус зарезервированное. Отрицательное — недостача. */
export const available = (r: StockRow): number => Number(r.onHand) - Number(r.reserved);

function row(r: StockRow, i: number): string {
  const free = available(r);
  return `<tr data-testid="stock-row-${i}" data-nomenclature="${esc(r.nomenclatureId)}">
  <td>${esc(r.nomenclature)}${r.package_quantity?`<br><small>Учёт · ${esc(r.unit)} · 1 уп. = ${num(r.package_quantity)} ${esc(r.unit)}</small>`:''}</td>
  <td class="c-code">${esc(r.article ?? '—')}</td>
  <td>${esc(r.warehouse ?? '—')}</td>
  <td>${esc(r.zone ?? 'Без зоны')}</td>
  <td class="c-code">${esc(r.cell ?? '—')}</td>
  <td class="c-num">${esc(num(r.onHand))}</td>
  <td class="c-num" data-testid="stock-reserved-${i}">${esc(num(r.reserved))}</td>
  <td class="c-num${free < 0 ? ' stock-negative' : ''}">${esc(num(String(free)))}</td>
</tr>`;
}


const labels = { onHand: 'На складе', reserved: 'Резерв', free: 'Свободно', zone: 'Зона' };
type Column = keyof typeof labels;
type Choice = { id: string; label: string };
export interface StockResult {
  total: number;
  reserved: string;
  shortage: number;
  items: StockRow[] | null;
  warehouses: Choice[] | null;
  zones: Choice[] | null;
  cells: Choice[] | null;
}

export function stockParams(input: Record<string, string>) {
  const page = Number(input.page);
  const key = input.sort?.replace(/-asc$/, '');
  const sort: Column = key === 'reserved' || key === 'free' || key === 'zone' ? key : 'onHand';
  return {
    name: input.name?.trim() ?? '', article: input.article?.trim() ?? '',
    zone: input.zone ?? '', warehouse: input.warehouse ?? '', cell: input.cell ?? '',
    sort, asc: input.sort === sort + '-asc',
    size: sizes.includes(Number(input.size)) ? Number(input.size) : 50,
    page: Number.isInteger(page) && page > 0 && page <= 2147483647 ? page : 1,
  };
}
export type StockParams = ReturnType<typeof stockParams>;

function filters(q: StockParams, data: StockResult): string {
  const choices = (items: Choice[] | null, current: string) =>
    option('', 'Все', current) + (items ?? []).map(o => option(o.id, o.label, current)).join('');
  const current = q.sort + (q.asc ? '-asc' : '');
  const sorts = Object.entries(labels).map(([id, label]) =>
    option(id, label + ' ↓', current) + option(id + '-asc', label + ' ↑', current)).join('');
  return `<form class="stock-filters" action="/stock" method="get" id="stock-filters">
    <label>Номенклатура<input type="search" name="name" placeholder="Часть названия" value="${esc(q.name)}"></label>
    <label>Артикул<input type="search" name="article" placeholder="Часть артикула" value="${esc(q.article)}"></label>
    <label>Склад<select name="warehouse">${choices(data.warehouses, q.warehouse)}</select></label>
    <label>Зона<select name="zone">${choices(data.zones, q.zone)}</select></label>
    <label>Ячейка<select name="cell">${choices(data.cells, q.cell)}</select></label>
    <label>Сортировка<select name="sort">${sorts}</select></label>
    <label>На странице<select name="size">${sizes.map(n => option(String(n), String(n), String(q.size))).join('')}</select></label>
    <button class="primary">Применить</button><a class="btn" href="/stock">Сбросить</a>
  </form>`;
}

export function stockBody(q: StockParams, data: StockResult): string {
  const form = filters(q, data);
  if (!data.items?.length) {
    const message = q.name || q.article || q.warehouse || q.zone || q.cell
      ? 'По заданным условиям остатков нет. <a href="/stock">Сбросить фильтры</a>'
      : 'Склад пуст. Проведите приёмку или заведите остаток движением.';
    return `${form}<p data-testid="stock-empty">${message}</p>`;
  }
  const {name,article,warehouse,zone,cell}=q;
  const pages = pagination('/stock','остатков',q,data.total,new URLSearchParams({
    name,article,warehouse,zone,cell,sort:q.sort+(q.asc?'-asc':''),size:String(q.size)
  }));
  const header = (key: Column) => {
    const active = q.sort === key;
    const direction = active ? (q.asc ? 'ascending' : 'descending') : 'none';
    return `<th class="${key === 'zone' ? '' : 'c-num'}" aria-sort="${direction}">${labels[key]}${active ? (q.asc ? ' ↑' : ' ↓') : ''}</th>`;
  };
  return `${form}
  <p class="hint" data-testid="stock-summary">
    Позиций: <strong>${data.total}</strong> · зарезервировано: <strong>${esc(num(data.reserved))}</strong>${
      data.shortage ? ` · <strong class="stock-negative">недостача по ${data.shortage} поз.</strong>` : ''}
  </p>
  ${pages}
  <div class="stock-scroll"><table class="stock" data-testid="stock-table">
    <thead><tr>
      <th>Номенклатура</th><th>Артикул</th><th>Склад</th>${header('zone')}<th>Ячейка</th>
      ${header('onHand')}${header('reserved')}${header('free')}
    </tr></thead>
    <tbody>${data.items.map(row).join('\n')}</tbody>
  </table></div>
  ${pages}`;
}
