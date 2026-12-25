import { COLUMNS } from './import-template.ts';
import { esc } from './views/html.ts';

export function clientSheetPage(paste: string): string {
  return `<div class="client-sheet"><section class="sheet-card" data-testid="import-panel">
      ${paste}
    </section>
    <details class="import sheet-card sheet-manual">
      <summary>Добавить позиции вручную</summary>

      <form class="sheet-entry" data-testid="import-form">
        <label>Срочность / комментарий заказчика <input name="urgency" data-testid="import-urgency"></label>
        <label>Машина ГРЗ (ФАКТ) <input name="vehiclePlate" data-testid="import-plate"></label>
        <label>Территория (ФАКТ) <input name="territory" data-testid="import-territory"></label>
        <label>Наименование (ФАКТ) <input name="name" data-testid="import-name" pattern=".*\\S.*" required></label>
        <label>Артикул (ФАКТ) <input name="article" data-testid="import-article"></label>
        <label>Кол-во (ФАКТ) <input name="qty" data-testid="import-qty" size="4" required></label>
        <label>Ед. изм. (ФАКТ) <input name="unit" data-testid="import-unit" size="4" value="шт"></label>
        <div class="sheet-buttons"><button type="button" data-cancel-edit hidden>Отменить правку</button><span data-entry-action>Добавить позицию</span><button type="submit" class="sheet-primary" data-testid="import-submit">Добавить позицию</button></div>
      </form>
      <section data-manual-preview hidden>
        <h3 aria-live="polite"></h3>
        <div class="sheet-scroll"><table><thead><tr>${COLUMNS.map(title=>`<th scope="col">${esc(title)}</th>`).join('')}<th>Действия</th></tr></thead><tbody></tbody></table></div>
        <div class="sheet-buttons"><button type="submit" form="new-order" disabled class="sheet-primary" data-testid="manual-create">Создать заказ</button></div>
      </section>
      <div data-manual-errors role="alert"></div>
    </details></div>`;
}
