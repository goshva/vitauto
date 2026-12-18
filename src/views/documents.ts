import { esc } from './html.ts';

// Таблица документов: возвраты, отгрузки, заказы поставщику, заказ-наряды.
//
// Одна таблица на четыре вида: отличаются они только набором состояний, а он
// приходит из домена. Кнопки строятся из ТОЙ ЖЕ таблицы состояний, что проверяет
// API, — поэтому кнопка не может появиться там, где переход запрещён (C21).

export interface DocumentRow {
  id: string;
  number: string | null;
  date: string;
  status: string;
  /** Название состояния для оператора. */
  statusTitle: string;
  /** Допустимые переходы: целевой статус и его название. */
  next: { to: string; title: string }[];
}

export function documentPrintLink(kind:string, id:string, number?:string|null) {
  const title = 'Печать документа '+esc(number || 'без номера');
  return `<a class="doc-print" href="/documents/${esc(kind)}/${esc(id)}/print" title="${title}" aria-label="${title}">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
      <path d="M6 8V3h12v5M6 17H3V8h18v9h-3M6 13h12v8H6zM17 10.5h2"/>
    </svg>Печать</a>`;
}

function row(kind: string, doc: DocumentRow): string {
  const card = kind === 'supplier-orders' ? '/documents/supplier-orders/'+esc(doc.id) : '';
  const label = 'Просмотреть документ '+esc(doc.number ?? 'без номера');
  const eye = `<a class="doc-eye" href="/documents/${esc(kind)}/${esc(doc.id)}" aria-label="${label}" title="${label}">
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
      <path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3.3"/>
    </svg></a>`;
  const buttons = card ? `<a href="${card}">Открыть заказ</a>` : doc.next
    .map(
      (n) => `<button type="button" data-testid="doc-action-${esc(doc.id)}-${esc(n.to)}"
        ${kind==='shipments' && n.to==='shipped'?'hx-confirm="Подтвердить выдачу и списание всех строк этой ведомости?"':''}
        hx-post="/ui/documents/${esc(kind)}/${esc(doc.id)}/${esc(n.to)}"
        hx-target="body" hx-swap="innerHTML">${esc(n.title)}</button>`,
    )
    .join('\n        ');

  return `<tr id="doc-${esc(doc.id)}" data-testid="doc-${esc(doc.id)}" data-status="${esc(doc.status)}">
  <td class="c-code">${card ? `<a href="${card}">${esc(doc.number ?? 'Без номера')}</a>` : esc(doc.number ?? '—')}</td>
  <td class="c-num">${esc(doc.date)}</td>
  <td data-testid="doc-status-${esc(doc.id)}" class="c-status">
    <span class="s-${esc(doc.status)}">${esc(doc.statusTitle)}</span></td>
  <td class="doc-actions">${eye} ${documentPrintLink(kind,doc.id,doc.number)} ${buttons}</td>
</tr>`;
}

export function documentsTable(kind: string, rows: DocumentRow[]): string {
  return `<table class="docs" data-testid="documents-table" data-kind="${esc(kind)}">
  <thead>
    <tr>
      <th>Номер</th>
      <th class="c-num">Дата</th>
      <th>Состояние</th>
      <th>Действия</th>
    </tr>
  </thead>
  <tbody>
${rows.map((d) => row(kind, d)).join('\n')}
  </tbody>
</table>`;
}
