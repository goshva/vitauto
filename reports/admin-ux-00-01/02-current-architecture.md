# 02 — Текущая архитектура реестра строк (ADMIN-UX-00/01 Gate A2)

## Фактическая структура (HEAD a6be881), а не предположение

### Слой экрана (HTMX)
```
браузер admin
  GET  /lines                       -> server.ts:77 linesPage() [html] (roleOf(c), filtersOf(query))
  GET  /ui/lines/panel              -> lines-ui.ts:113 linesPanel() [hx-fragment, outerHTML #lines-panel]
  POST /ui/lines/:id/toggle         -> lines-ui.ts:119  (line_mark flip)
  POST /ui/lines/unmark             -> lines-ui.ts:139  (update line_mark set marked=false where marked)
  POST /ui/lines/step               -> lines-ui.ts:150  (делегирует app.request('/lines/step'))
  POST /ui/lines/transition         -> lines-ui.ts:176  (делегирует app.request('/lines/transition'))
  POST /ui/lines/job                -> lines-ui-actions.ts:30
  POST /ui/lines/supply             -> lines-ui-actions.ts:70
  POST /ui/lines/import             -> lines-ui-actions.ts:99
  POST /ui/lines/zone               -> lines-ui-warehouse.ts:30
  POST /ui/lines/cell               -> lines-ui-warehouse.ts:67
  POST /ui/lines/:id/offer          -> lines-ui-actions.ts:149 (делегирует /lines/:id/supply-option)
```
- Рендер таблицы: `src/views/canon-lines.ts:25 canonTableHtml(rows, {view,role,statuses,signedOriginal:false})` — 58 колонок из CANON_COLUMNS (columns.json), групповой заголовок, sticky-шапка; ячейка `delivery_term` — offer-select (не 59-я колонка).
- Проекция ячейки: `src/domain/canon-projection.ts:27 projectCanonLine` — состояния VALUE/NULL_VALUE/ZERO_VALUE/RESTRICTED_VALUE/SOURCE_NOT_IMPLEMENTED/SOURCE_UNAVAILABLE; cost-поля вырезаются серверно для COST_HIDDEN_ROLES (`stripRestrictedRow`).
- Политика ячейки: `src/domain/cell-policy.ts:20 effectiveCell(CellPolicyContext)` — запрет выше не отменяется (OD-ARM-02), docGateCols → VISIBLE_READONLY без signedOriginal.
- Панель действий: `src/views/actions.ts:49 actionsPanel(marked)` — кнопки из ТОЙ ЖЕ таблицы переходов, что проверяет API (src/domain/transition.ts TRANSITIONS); пересечение по всем отмеченным (commonTransitions); шаги процесса вместо переходов, когда все отмеченные в процессе (stepsPanel); частичная доступность — toast + кнопка «Снять выделение со всех»; цепочка — chainPanel (нижняя плавающая панель).
- Отбор: `src/lines-filters.ts` LineFilters (zod: view/status/number/name/article/clientNumber/customer/supplier/urgency/base/plate/comment/dateFrom/dateTo/qtyFrom/qtyTo/marked/limit/cursor); `filtersPanel` (views/filters.ts) — значения приходят С СЕРВЕРА (комментарий lines-ui.ts:50-53).
- Отметки: DB `line_mark(id uuid PK, marked boolean, marked_by_id uuid)` — колонка пользователя ЕСТЬ в схеме (migration 0000), но НИ ОДИН запрос не пишет и не фильтрует `marked_by_id` (см. 04, доказательство P04).

### Границы ответственности (что где живёт)
| Возможность | Фактический компонент | Доказательство |
|---|---|---|
| HTML таблица 58 | views/canon-lines.ts canonTableHtml | :25-53 (прочитано) |
| Состояния ячеек | domain/canon-projection.ts | :27-43 |
| Политика (ACL/подписание/закрытые) | domain/cell-policy.ts effectiveCell | :20-53 |
| Загрузка строк | lines-query.ts canonLoadRows (select … marked …) | :13 (прочитано) |
| Отметки (выбор) | lines-ui.ts loadMarked/toggle/unmark | :26-42, 119-144 |
| Массовые операции | lines-ui-actions.ts (job/supply/import), lines-ui-warehouse.ts (cell/zone), offer | маршруты выше |
| Переходы статусов | API /lines/step + /lines/transition (делегирование app.request) | lines-ui.ts:156,182 |
| Ошибки | problem.ts Problem/ProblemResponse; server onError 500 internal | server.ts:68-74 |
| Авторизация | auth.roleOf(c) (cookie сессии), sessionHeaders внутреннего вызова | internal-call.ts sessionHeaders |
| Контекст фильтра | linesPanel(op, filters, role) — вызовы действий передают **{}** | lines-ui.ts:131,143,162,189 |

## Архитектурное противоречие, выявленное в A2 (важно для C/D/E)
- единый физический механизм `line_mark` обслуживает ДВА разных понятия: (а) долговременную бизнес-отметку и (б) временный выбор строк для операции. Selector-логика (loadMarked → loadAll) не ограничена ни пользователем, ни сессией, ни видимым набором. Это первопричина P02/P03/P04/P11 — см. 06/07/08.
- действия перерисовывают панель с `filters={}` (lines-ui.ts:131/143/162/189) → потеря действующего отбора после операции (P06).
- маршруты-действия игнорируют HTTP-результат внутреннего `app.request` и всегда перерисовывают панель «как успех» (P05): step (156-162), transition (182-189), offer (см. 159) — проверено чтение кода.
- effectiveCell исполняется с fabricated-контекстом `status: '', authorId: null, signedOriginal: false, lineClosed: false, documentRegistered: false` (canon-lines.ts:36) вместо фактического статуса/автора строки → политика панели не отражает реальный объект (P12).

## Gate A2 (статический факт)
Для каждой операции над строкой цепочка «UI → HTTP → авторизация → бизнес-логика → БД → ответ → UI» установлена фактически (таблица выше + 03/04). «Фактическое использование» доказано чтением кода маршрутов и делегирования (`app.request('/lines/step')` — реальный вызов, не объявление импорта). Ограничение: живой прогон цепочки — BLOCKED_ENV (A1).

Полная переработка политики 58 колонок — ADMIN-UX-02 (запрет задания «полная переработка политики редактирования не входит в объём»; текущие обязательства F1: политика выбора, массовые операции, отсутствие раскрытия закрытых, отсутствие новых обходов ACL, отсутствие фиктивной доступности).