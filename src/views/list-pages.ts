import { esc } from './html.ts';

export const sizes = [10, 25, 50, 100];

export function option(id: string, label: string, current: string): string {
  return `<option value="${esc(id)}"${id === current ? ' selected' : ''}>${esc(label)}</option>`;
}

export function pagination(path:string, label:string, q:{page:number;size:number}, total:number, params:URLSearchParams): string {
  const last = Math.ceil(total / q.size);
  if (last < 2) return '';
  const page = Math.min(q.page, last);
  const link = (n: number, label = String(n)) =>
    `<a href="${path}?${esc(params.toString())}&amp;page=${n}">${label}</a>`;
  const links = [];
  if (page > 1) links.push(link(page - 1, '← Назад'));
  let previous = 0;
  for (const n of new Set([1, page - 2, page - 1, page, page + 1, page + 2, last])) {
    if (n < 1 || n > last) continue;
    if (n > previous + 1) links.push('…');
    links.push(n === page ? `<strong aria-current="page">${n}</strong>` : link(n));
    previous = n;
  }
  if (page < last) links.push(link(page + 1, 'Вперёд →'));
  return `<nav class="stock-pages" aria-label="Страницы ${esc(label)}">
    <span>${(page - 1) * q.size + 1}–${Math.min(total, page * q.size)} из ${total}</span>
    ${links.join(' ')}</nav>`;
}
