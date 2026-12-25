import {createForm} from './directories.ts';
import {byKey} from '../directory-spec.ts';
import type { OrderCustomer } from '../import-customers.ts';
import { icon } from './icons.ts';
import { esc } from './html.ts';
import { COLUMNS, parsePasted, todayOrderDate } from '../import-template.ts';

export interface PasteDone {
  number: string;
  lines: number;
}

function addContractUrl(customerId: string) {
  return '/directories?kind=contracts&party=' + encodeURIComponent(customerId);
}

export function issues(errors: string[], customerId = '') {
  return errors.length ? `<div class="sheet-issues" role="alert" data-testid="paste-errors">
    <strong>Исправьте ошибки перед загрузкой заказа</strong><ul>${errors.map(e => customerId && e.includes('действующ') && e.includes('договор')
    ? `<li>Выберите действующий договор или <a href="${esc(addContractUrl(customerId))}" target="_blank" rel="noopener">добавьте договор в справочник</a>.</li>`
    : `<li>${esc(e)}</li>`).join('')}</ul></div>` : '';
}

function grid(rows: ReturnType<typeof parsePasted>['rows']) {
  return `<div class="sheet-scroll" tabindex="0" role="region" aria-label="Таблица позиций"><table>
    <thead><tr>${COLUMNS.map(title => `<th scope="col">${esc(title)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${[r.urgencyText, r.plate, r.base, r.name, r.article, r.quantity, r.unit]
    .map(value => `<td>${esc(value ?? '—')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export function importPanel(
  template: string,
  customers: OrderCustomer[],
  errors: string[] = [],
  done?: PasteDone,
  customer?:Parameters<typeof createForm>[0]['customer'],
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
  <div class="sheet-heading"><h2>Заявка клиента</h2></div>
  <form id="new-order" hx-post="/ui/lines/paste" hx-target="#paste-panel" hx-swap="outerHTML"
        data-testid="paste-form" hx-encoding="multipart/form-data" hx-sync="this:drop" hx-disabled-elt="find [type=submit]">
      <fieldset class="order-parties">
        <legend>Для всех строк заказа</legend>
        <label class="paste-field">Поиск заказчика
          <input type="search" autocomplete="off" placeholder="Название или ИНН" data-testid="customer-search">
        </label>
        <div class="paste-field">
          <label for="order-customer">Заказчик</label>
          <a hidden href="#directory-add" data-new-customer aria-haspopup="dialog" aria-controls="directory-add">Добавить нового</a>
          <select id="order-customer" required name="customerId" data-testid="order-customer">
            <option value="">Выберите заказчика</option>
            ${customers.map(c => `<option value="${esc(c.id)}" data-contracts="${esc(JSON.stringify(c.contracts))}"
              data-add-contract="${esc(addContractUrl(c.id))}" data-search="${esc(c.full_name)}">${esc(c.name)}${c.inn ? ' · ИНН ' + esc(c.inn) : c.code ? ' · ' + esc(c.code) : ''}</option>`).join('')}
          </select>
        </div>
        <label class="paste-field">Договор заказчика (необязательно)
          <select name="contractId" data-testid="order-contract" disabled>
            <option value="">Сначала выберите заказчика</option>
          </select>
        </label>
        <label class="paste-field">Дата заказа
          <input type="date" name="orderDate" data-testid="order-date" required min="0001-01-01" max="9999-12-31" value="${todayOrderDate()}">
        </label>
        <label class="paste-field">Номер заказа клиента
          <input type="text" name="clientOrderNumber" data-testid="client-order-number" autocomplete="off" placeholder="Из файла, если не указан" title="Введённый номер заменит номер из файла во всех позициях">
        </label>
        <a data-add-contract-link hidden target="_blank" rel="noopener">Добавить договор</a>
        <small role="status" aria-live="polite">Заказчик, дата и выбранный договор применяются ко всем позициям.</small>
      </fieldset>
    <input type="hidden" name="manualRows" disabled>
    <section class="order-upload">
      <h3>Загрузите файл или добавьте позиции вручную</h3>
      <details class="sheet-example" data-testid="paste-example">
        <summary>Образец заполнения</summary>
        <p><strong>Артикул</strong> возьмите из заявки заказчика. Он может отличаться от внутреннего артикула ВитАвто.</p>
        <div data-testid="paste-example-text">${grid(parsePasted(template).rows)}</div>
        <p>Загружайте только поля ФАКТ из заявки клиента. Наша номенклатура, складские остатки, партия, статус, цена, РРЦ, оплата и поставщик заполняются после загрузки на следующих этапах.</p>
        <p><strong>Как проверить сопоставление на M2 в демобазе</strong></p>
        <ol>
          <li>Проверьте автоматическую привязку по артикулу FLT-OIL-001 к позиции «Фильтр масляный».</li>
          <li>Для второй строки замените в поиске код клиента ART-CLIENT-002 на «Колодки тормозные передние» и выберите BRK-FR-001. В колонке «Срок поставки» нажмите «Добавить предложение поставщика» или «+», если уже есть предложения.</li>
        </ol>
        <p>Откройте карточку строки и сравните «Заявка клиента (ФАКТ)» и «Наша номенклатура».</p>
      </details>
      <div class="paste-field">
        <label for="paste-workbook"><strong>Шаблоны и файл заявки клиента</strong></label>
        <div class="sheet-buttons workbook-actions">
          <ol class="workbook-guide" aria-label="Как подготовить заявку">
            <li>${icon('download')}Скачайте</li>
            <li>${icon('sheetEdit')}Отредактируйте</li>
            <li>${icon('upload')}Загрузите</li>
          </ol>
          <div class="workbook-templates">
            <a class="sheet-download sheet-primary" href="/ui/lines/template?format=xlsx" data-testid="excel-template" download>Скачать шаблон Excel</a>
            <a class="sheet-download" href="/ui/lines/template" data-testid="paste-template-link" download>Скачать шаблон CSV</a>
          </div>

          <input id="paste-workbook" type="file" required name="workbook" accept=".xlsx,.xls,.csv" data-testid="paste-file">
        </div>
        <details class="sheet-example">
          <summary>Правила загрузки</summary>
          <p>Артикулы с ведущими нулями храните в текстовом формате. Первый лист · до 5 МБ. Один файл создаёт один заказ. При точном совпадении артикула или названия деталь привяжется автоматически. Неоднозначные и неизвестные позиции проверьте на M2.</p>
        </details>
      </div>
      <p data-file-result role="status"></p>
      <section data-file-preview hidden aria-labelledby="file-preview-title">
        <h3 id="file-preview-title">Предпросмотр заявки</h3>
        <input type="hidden" name="previewEdits" disabled>
        <p data-preview-error role="alert"></p>
        <div class="sheet-scroll" tabindex="0">
          <table aria-labelledby="file-preview-title">
            <thead><tr>${['Строка','Вид услуги','Наименование','Артикул','Кол-во','Ед. изм.','Автомобиль / ГРЗ','Территория','Срочность','Комментарий и ссылки','№ заказа клиента'].map(title=>`<th scope="col">${title}</th>`).join('')}</tr></thead>
            <tbody></tbody>
          </table>
        </div>
        <div data-preview-pages hidden>
          <button type="button" data-prev-page>Предыдущие</button>
          <span role="status"></span>
          <button type="button" data-next-page>Следующие</button>
        </div>
        <label><input type="checkbox" data-confirm-file disabled required> Данные проверены, подтверждаю создание заказа</label>
      </section>
      <div id="import-errors" aria-live="polite">${issues(errors)}</div>

      <div class="sheet-buttons"><span data-submit-hint role="status" id="order-submit-hint"></span><button type="button" data-clear-file hidden>Убрать файл</button>
      <button disabled type="submit" class="sheet-primary" aria-describedby="order-submit-hint" data-testid="paste-submit">Добавить заказ</button></div>
    </section>
  </form>
  ${createForm({d:byKey('customers')!,customer,values:{},options:{},error:''})}
</div>`;
}
