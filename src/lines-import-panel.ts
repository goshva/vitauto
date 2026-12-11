// ПАНЕЛЬ ВСТАВКИ ЗАЯВКИ КЛИЕНТА (N1 → M1).
//
// Вынесена из `lines-ui.ts` по размеру, но разделение вышло по смыслу: это САМОСТОЯТЕЛЬНЫЙ
// БЛОК РАЗМЕТКИ — форма загрузки листа клиента, — и он не зависит ни от списка строк, ни от
// отбора. У него своя причина меняться: меняются поля заявки, а не экран целиком.

/**
 * Панель свёрнута в `details`: загрузка листа нужна не каждый день, а место занимает.
 *
 * ВСТАВКА ИЗ БУФЕРА — ОТДЕЛЬНАЯ ФОРМА, а не поле в этой: заявку присылают таблицей из Excel,
 * и вставлять её надо ЦЕЛИКОМ, а не по одной строке. Шаблон скачивают, заполняют и вставляют
 * одним куском — это быстрее и меньше поводов ошибиться.
 */
export function clientSheetPage(paste: string): string {
  return `<section class="card" data-testid="import-panel">
      <h2>Вставить заявку из Excel</h2>
      ${paste}
    </section>
    <details class="import">
      <summary>Ввести одну позицию вручную</summary>

      <form data-testid="import-form" hx-post="/ui/lines/import"
            hx-swap="none" hx-on::after-request="if (event.detail.successful) location.assign('/lines')">
        <label>Наименование <input name="name" data-testid="import-name" pattern=".*\\S.*" required></label>
        <label>Артикул <input name="article" data-testid="import-article"></label>
        <label>Кол-во <input name="qty" data-testid="import-qty" size="4"></label>
        <label>Ед. <input name="unit" data-testid="import-unit" size="4" value="шт"></label>
        <label>№ заказа клиента <input name="clientNumber" data-testid="import-client-number"></label>
        <button type="submit" data-testid="import-submit">Создать заказ</button>
      </form>
    </details>`;
}
