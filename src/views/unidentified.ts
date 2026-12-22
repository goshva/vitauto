import { esc } from './html.ts';

// Экран неопознанных позиций: розыск и привязка номенклатуры (K8, A1).
//
// API было с самого начала, а экрана не было — на него ссылалась модель, и оператор
// не мог сделать то, что описано в сценарии. Здесь тот же слой, что у `/stock`:
// представление отдельно от маршрутов.
//
// Действие ДЕЛЕГИРУЕТ в API (`/lines/{id}/bind`), как действия документов: логика
// сопоставления остаётся в одном месте, а не повторяется в экране.

export interface UnidentifiedRow {
  id: string;
  version: number;
  status: string;
  quantity: string | null;
  factName: string | null;
  factArticle: string | null;
  factQty: string | null;
  plate: string | null;
  cell: string | null;
  comment: string | null;
}

/** Кнопка правки состава заявки — тот же контракт, что у реестра строк (`order-grid.js`). */
function editButton(r: UnidentifiedRow, field: string, title: string, editor: string, value: unknown): string {
  const display = value === null || value === undefined ? '' : String(value);
  return `<button type="button" class="edit-grid-value" data-field="${esc(field)}" data-version="${r.version}"
    data-title="${esc(title)}" data-editor="${esc(editor)}" data-value="${esc(display)}"
    aria-label="Изменить: ${esc(title)}">${esc(display) || '<span class="empty">—</span>'}</button>`;
}

/** Ячейка с правкой для администратора: значение + кнопка (до связи с номенклатурой). */
function factCell(r: UnidentifiedRow, field: string, title: string, editor: string, value: unknown, extra: string = ''): string {
  return `<td data-row-id="${esc(r.id)}"${extra}>${editButton(r, field, title, editor, value)}</td>`;
}

export interface Option {
  id: string;
  title: string;
}

function row(r: UnidentifiedRow, zones: Option[], admin: boolean): string {
  const zoneOptions = zones
    .map((o) => `<option value="${esc(o.id)}">${esc(o.title)}</option>`)
    .join('\n        ');

  const nameCell = admin ? factCell(r, 'fact_name', 'Название в заявке', 'text', r.factName) : `<td>${esc(r.factName ?? '—')}</td>`;
  const articleCell = admin ? factCell(r, 'fact_article', 'Артикул заявки', 'text', r.factArticle, ' class="c-code"') : `<td class="c-code">${esc(r.factArticle ?? '—')}</td>`;
  const factQtyCell = admin ? factCell(r, 'fact_qty', 'Количество в заявке', 'number', r.factQty, ' class="c-num"') : '';
  const qtyCell = admin ? factCell(r, 'quantity', 'Количество', 'number', r.quantity, ' class="c-num"') : `<td class="c-num">${esc(r.quantity ?? '—')}</td>`;
  const plateCell = admin ? factCell(r, 'vehicle_plate', 'Госномер в заявке', 'text', r.plate) : `<td>${esc(r.plate ?? '—')}</td>`;
  const commentCell = admin ? factCell(r, 'comment', 'Комментарий', 'textarea', r.comment, ' class="c-comment"') : `<td class="c-comment">${esc(r.comment ?? '—')}</td>`;

  return `<tr data-testid="unidentified-${esc(r.id)}">
  ${nameCell}
  ${articleCell}
  ${factQtyCell}
  ${qtyCell}
  <td data-row-id="${esc(r.id)}" class="c-code">${esc(r.cell ?? '—')}</td>
  ${plateCell}
  ${commentCell}
  <td>
    <form class="bind" hx-post="/ui/unidentified/bind" hx-target="#unidentified-panel" hx-swap="outerHTML">
      <input type="hidden" name="lineId" value="${esc(r.id)}">
      <input type="search" class="part-search" aria-label="Поиск по артикулу или названию"
             placeholder="Артикул или название" maxlength="200" autocomplete="off">
      <select name="nomenclatureId" required aria-label="Деталь из каталога" data-testid="bind-nomenclature-${esc(r.id)}">
        <option value="">Введите запрос</option>
      </select>
      <select name="zoneId" title="Куда положить после опознания">
        <option value="">оставить где лежит</option>
        ${zoneOptions}
      </select>
      <button type="submit" data-testid="bind-submit-${esc(r.id)}">Опознать</button>
    </form>
  </td>
</tr>`;
}

export function unidentifiedTable(
  rows: UnidentifiedRow[],
  zones: Option[],
  admin: boolean,
): string {
  if (rows.length === 0) {
    return `<p data-testid="unidentified-empty">Неопознанных позиций нет.
      Сюда попадают строки без номенклатуры — те, что кладовщик не смог сопоставить.</p>`;
  }

  return `<table class="unidentified" data-testid="unidentified-table">
  <thead><tr>
    <th>Как пришло</th><th>Артикул</th>${admin ? '<th class="c-num">В заявке</th>' : ''}<th class="c-num">Кол-во</th>
    <th>Ячейка</th><th>Машина</th><th>Комментарий</th><th>Опознать</th>
  </tr></thead>
  <tbody>
${rows.map((r) => row(r, zones, admin)).join('\n')}
  </tbody>
</table>`;
}

/** Сводка: сколько ждёт опознания. */
export function unidentifiedSummary(rows: UnidentifiedRow[]): string {
  const noArticle = rows.filter((r) => !r.factArticle).length;
  return `<p class="hint" data-testid="unidentified-summary">
    Ждут опознания: <strong>${rows.length}</strong>${
      noArticle ? ` · без артикула: <strong>${noArticle}</strong>` : ''}
  </p>`;
}

/** Модальное окно подтверждения правки — тот же слой, что у реестра строк. */
export function lineWarningDialog(actorId: string): string {
  return `<dialog id="line-warning" class="modal" data-actor="${esc(actorId)}"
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
  </dialog>`;
}