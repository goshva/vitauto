export function clientSheetPage(paste: string): string {
  return `<div class="client-sheet"><section class="sheet-card" data-testid="import-panel">
      ${paste}
    </section>
    <details class="import sheet-card sheet-manual">
      <summary>Ввести одну позицию вручную</summary>

      <form class="sheet-entry" data-testid="import-form" hx-post="/ui/lines/import"
            hx-swap="none" hx-on::after-request="if (event.detail.successful) location.assign('/lines')">
        <label>Срочность / комментарий заказчика <input name="urgency" data-testid="import-urgency"></label>
        <label>Машина ГРЗ (ФАКТ) <input name="vehiclePlate" data-testid="import-plate"></label>
        <label>Территория (ФАКТ) <input name="territory" data-testid="import-territory"></label>
        <label>Наименование (ФАКТ) <input name="name" data-testid="import-name" pattern=".*\\S.*" required></label>
        <label>Артикул (ФАКТ) <input name="article" data-testid="import-article"></label>
        <label>Кол-во (ФАКТ) <input name="qty" data-testid="import-qty" size="4" required></label>
        <label>Ед. изм. (ФАКТ) <input name="unit" data-testid="import-unit" size="4" value="шт"></label>
        <div class="sheet-buttons"><button type="submit" class="sheet-primary" data-testid="import-submit">Создать заказ</button></div>
      </form>
    </details></div>`;
}
