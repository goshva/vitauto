import type { OrderCustomer } from '../import-customers.ts';
import { esc } from './html.ts';
import { COLUMNS, parsePasted } from '../import-tpl.ts';

// Форма вставки заявки (ФТ v2 п. 8).
//
// Экран устроен так, чтобы оператор не гадал:
//   1. ссылка на ШАБЛОН — файлом, потому что заполняют его в Excel;
//   2. образец шаблона прямо на экране — чтобы было видно, что копировать;
//   3. большое поле вставки, куда вставляют ЦЕЛИКОМ, вместе с шапкой.

export interface PasteDone {
  number: string;
  lines: number;
}

export function issues(errors: string[]) {
  return errors.length ? `<div class="sheet-issues" role="alert" data-testid="paste-errors">
    <strong>Исправьте ошибки перед загрузкой заказа</strong><ul>${errors.map(e => e.includes('действующ') && e.includes('договор')
      ? `<li>У заказчика нет действующего договора. Выберите другого заказчика или <a href="/directories?kind=contracts" target="_blank" rel="noopener">добавьте договор в справочник</a>.</li>`
      : `<li>${esc(e)}</li>`).join('')}</ul></div>` : '';
}

function grid(rows: ReturnType<typeof parsePasted>['rows']) {
  const value = (r: ReturnType<typeof parsePasted>['rows'][number], field: string) => {
    const map: Record<string, unknown> = {
      'Дата заказа': r.orderDate, '№ заказ внутренний наш': r.orderInternalNumber, '№ заказ клиент': r.clientNumber,
      'Срочность (ФАКТ) она же комментарий со стороны заказчика': r.urgencyText, 'Машина ГРЗ (ФАКТ)': r.plate,
      'Территория (ФАКТ)': r.base, 'Наименование (ФАКТ)': r.name, 'Артикул (ФАКТ)': r.article,
      'кол-во (ФАКТ)': r.quantity, 'ед. изм. (ФАКТ)': r.unit, 'Комментарий': r.comment,
    };
    return map[field] ?? '—';
  };
  return `<div class="sheet-scroll" tabindex="0" role="region" aria-label="Таблица позиций"><table>
    <thead><tr>${COLUMNS.map(title => `<th scope="col">${esc(title)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${COLUMNS.map(field => `<td>${esc(value(r, field) ?? '—')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export function pastePreview({ rows, errors }: ReturnType<typeof parsePasted>,matches?:(string|null)[]) {
  const linked=matches?.filter(Boolean).length??0;
  const info=matches ? `<p>Автоматически привяжутся · ${linked}. На сверку · ${rows.length-linked}.</p>` : '';
  return issues(errors) + (rows.length ? `<strong>Позиций к загрузке · ${rows.length}</strong>${info}${grid(rows)}` : '');
}

export function importPanel(
  template: string,
  customers: OrderCustomer[],
  errors: string[] = [],
  done?: PasteDone,
  draft = '',
): string {
  const doneBlock = done
    ? `<p class="hint" data-testid="paste-done">
        Заказ <strong>${esc(done.number)}</strong> создан: строк ${done.lines}.
        Строки в состоянии «Новый» — их видно в <a href="/lines">списке</a>.
      </p>`
    : '';

  return `<div id="paste-panel" data-testid="paste-panel"
    hx-on::before-swap="if (event.detail.xhr.status === 400 &amp;&amp; event.detail.xhr.getResponseHeader('Content-Type')?.includes('text/html')) event.detail.shouldSwap = true">
  ${doneBlock}
  <div class="sheet-heading"><h2>Заявка из Excel</h2>
    <a class="sheet-download" href="/ui/lines/template?format=xlsx" data-testid="excel-template" download>Скачать шаблон Excel</a>
    <a class="sheet-download" href="/ui/lines/template" data-testid="paste-template-link" download>Скачать шаблон CSV</a></div>
  <details class="sheet-example" data-testid="paste-example">
    <summary>Образец заполнения</summary>
    <div data-testid="paste-example-text">${grid(parsePasted(template).rows)}</div>
    <p>Загружайте только поля ФАКТ из заявки клиента. Наша номенклатура, складские остатки, партия, статус, цена, РРЦ, оплата и поставщик заполняются после загрузки на следующих этапах.</p>
    <p><strong>Как проверить сопоставление на M2 в демобазе</strong></p>
    <ol>
      <li>Проверьте автоматическую привязку по артикулу FLT-OIL-001 к позиции «Фильтр масляный».</li>
      <li>Для колодок замените в поиске код клиента КЛ-000742 на «Колодки тормозные передние» и выберите BRK-FR-001. В колонке «Срок поставки» нажмите «Добавить предложение поставщика» или «+», если уже есть предложения.</li>
    </ol>
    <p>Откройте карточку строки и сравните «Заявка клиента (ФАКТ)» и «Наша номенклатура».</p>
  </details>

  <form hx-post="/ui/lines/paste" hx-target="#paste-panel" hx-swap="outerHTML"
        data-testid="paste-form" hx-encoding="multipart/form-data" hx-sync="this:drop" hx-disabled-elt="find [type=submit]">
    <input type="hidden" name="matching" value="exact">
    <fieldset class="order-parties">
      <legend>Для всех строк заказа</legend>
      <label class="paste-field">Поиск заказчика
        <input type="search" autocomplete="off" placeholder="Название или ИНН" data-testid="customer-search">
      </label>
      <label class="paste-field">Заказчик
        <select required name="customerId" data-testid="order-customer">
          <option value="">Выберите заказчика</option>
          ${customers.map(c => `<option value="${esc(c.id)}" data-contracts="${esc(JSON.stringify(c.contracts))}"
            data-search="${esc(c.full_name)}">${esc(c.name)}${c.inn ? ' · ИНН '+esc(c.inn) : c.code ? ' · '+esc(c.code) : ''}</option>`).join('')}
        </select>
      </label>
      <label class="paste-field">Договор заказчика
        <select required name="contractId" data-testid="order-contract" disabled>
          <option value="">Сначала выберите заказчика</option>
        </select>
      </label>
      <small role="status" aria-live="polite">Заказчик и договор будут указаны в заказе и каждой детали.</small>
    </fieldset>
    <label class="paste-field"><strong>Файл Excel или CSV</strong>
      <input type="file" name="workbook" accept=".xlsx,.xls,.csv" data-testid="paste-file"
        hx-on:change="document.getElementById('paste-preview').replaceChildren()">
      <small>Артикулы с ведущими нулями храните в текстовом формате. Первый лист · до 5 МБ. Один файл создаёт один заказ. При точном совпадении артикула или названия деталь привяжется автоматически. Неоднозначные и неизвестные позиции проверьте на M2.</small>
    </label>
    <label class="paste-field"><strong>Или вставьте данные из Excel</strong>
      <span>Скопируйте заполненные строки вместе с заголовками и вставьте сюда.</span>
      <textarea name="pasted" rows="5" data-testid="paste-input" placeholder="Вставьте ячейки из Excel (Ctrl+V)"
        hx-on:input="document.getElementById('paste-preview').replaceChildren()">${esc(draft)}</textarea>
    </label>
    <small class="hint">Поддерживаются табуляция, точка с запятой и запятая. Дробные количества можно вводить через запятую или точку.</small>
    <div id="paste-preview" aria-live="polite">${issues(errors)}</div>

    <div class="sheet-buttons"><button type="button" hx-post="/ui/lines/paste-preview" hx-target="#paste-preview"
      hx-include="closest form" hx-encoding="multipart/form-data" hx-swap="innerHTML">Проверить строки</button>
    <button type="submit" class="sheet-primary" data-testid="paste-submit">Загрузить заявку</button></div>
  </form>
</div>`;
}
