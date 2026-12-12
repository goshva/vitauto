import { esc } from './html.ts';
import { COLUMNS, parsePasted } from '../import-template.ts';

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

function issues(errors: string[]) {
  return errors.length ? `<div class="sheet-issues" role="alert" data-testid="paste-errors">
    <strong>Проверьте данные</strong><ul>${errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul></div>` : '';
}

function grid(rows: ReturnType<typeof parsePasted>['rows']) {
  return `<div class="sheet-scroll" tabindex="0" role="region" aria-label="Таблица позиций"><table>
    <thead><tr>${COLUMNS.map(title => `<th scope="col">${esc(title)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${[r.name,r.article,r.quantity,r.unit,r.plate,r.urgent ? 'Да' : '—',r.base,r.clientNumber]
      .map(value => `<td>${esc(value ?? '—')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export function pastePreview(text: string) {
  const { rows, errors } = parsePasted(text);
  return issues(errors) + (rows.length ? `<strong>Позиций к загрузке · ${rows.length}</strong>${grid(rows)}` : '');
}

export function importPanel(
  template: string,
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
    <a class="sheet-download" href="/ui/lines/template" data-testid="paste-template-link" download>Скачать шаблон CSV</a></div>
  <details class="sheet-example" data-testid="paste-example">
    <summary>Образец заполнения</summary>
    <div data-testid="paste-example-text">${grid(parsePasted(template).rows)}</div>
  </details>

  <form hx-post="/ui/lines/paste" hx-target="#paste-panel" hx-swap="outerHTML"
        data-testid="paste-form">
    <label class="paste-field"><strong>Данные из Excel</strong>
      <span>Скопируйте заполненные строки вместе с заголовками и вставьте сюда.</span>
      <textarea name="pasted" rows="5" data-testid="paste-input" placeholder="Вставьте ячейки из Excel (Ctrl+V)"
        hx-on:input="document.getElementById('paste-preview').replaceChildren()">${esc(draft)}</textarea>
    </label>
    <small class="hint">Поддерживаются табуляция, точка с запятой и запятая. Дробные количества можно вводить через запятую или точку.</small>
    <div id="paste-preview" aria-live="polite">${issues(errors)}</div>
    <input type="hidden" name="customerId" value="66666666-6666-6666-6666-666666666601">
    <div class="sheet-buttons"><button type="button" hx-post="/ui/lines/paste-preview" hx-target="#paste-preview"
      hx-include="closest form" hx-swap="innerHTML">Проверить строки</button>
    <button type="submit" class="sheet-primary" data-testid="paste-submit">Загрузить заявку</button></div>
  </form>
</div>`;
}
