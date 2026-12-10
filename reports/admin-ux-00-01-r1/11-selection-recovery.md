# R1/E1 — восстановление выбора строк (G09)

## Что было (P01 предыдущего аудита, статически подтверждено чтением HEAD)
- `src/views/canon-lines.ts:36` ячейка `cell_select` рендерилась как текст значения `marked` → в DOM «true»/«false» вместо элемента управления.

## Что сделано
- `markCellHtml` в существующей колонке `cell_select` (канон 58, НЕ 59-я):
  `<input type="checkbox" class="row-mark" data-testid="mark-canon-{id}" data-row-id hx-post="/ui/lines/{id}/toggle" hx-include="#lines-filter" hx-target="#lines-panel" hx-swap="outerHTML" hx-trigger="click change" role="checkbox" aria-checked>`.
- Отметка = выбор действующего лица (`line_selection`, E2) + совместимый дубль `line_mark.marked`/`marked_by_id` (глобальная семантика не тронута).
- Визуальное выделение: класс `row-marked` на `tr` отмеченной строки (канон-рендер, per-row).
- Счётчик: `actionsPanel` data-count/mark-count — выбор лица; панель: `data-selected-ids`, `data-hidden-count`, композиция скрытого состава `hidden-composition` + кнопка «Раскрыть состав выбора» (hx-include `#lines-filter`, `marked=true`).
- Восстановлена строка без дополнительной канон-колонки: th-канон = 58, td cell_select ровно один на строку (unit-проверка r1-canon-select).

## Проверяемость
- tests/unit/r1-canon-select.test.ts: флажок type=checkbox + data-testid + hx-include + нет текста true/false; снятие отметки без `checked`; row-marked только у отмеченной; 58 колонок / одна td cell_select.
- Реальный HTTP-маршрут: POST /ui/lines/:id/toggle на том же `linesUi` (регистрация в lines-ui-handlers.ts, routes.ts без изменений), GET /ui/lines/panel возвращает панель с отметкой. Живой прогон (Playwright/база) — BLOCKED_ENV (5434), записано в 18-runtime-dom.

## Не сделано (честно)
- Управление с клавиатуры в реальном браузере не прогонялось (нет БД/браузерного контура). Статически флажок нативный (Tab/Space/Enter).
- Контекстное меню/счётчик в реальном DOM — не проверено визуально (BLOCKED_ENV).