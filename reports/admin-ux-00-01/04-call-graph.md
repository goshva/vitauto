# 04 — Фактический граф вызовов (HEAD a6be881, статическое чтение кода)

## Главный сквозной поток «отметить → действие → перерисовка» (по строкам прочитанных файлов)

```
браузер администратора
  │  GET /lines (server.ts:77 wantsHtml → linesPage :94)
  │     → layout({active:'lines', body: importPanel() + linesPanel(op, filtersOf(query), roleOf(c))})
  │        linesPanel :69
  │          ├─ canonLoadRows(operation, filters)        [lines-query.ts — SQL view line_view, фильтры lines-filters.buildFilter]
  │          ├─ loadMarked() :26  SELECT id,status,process_id,process_step FROM line
  │          │                    WHERE id IN (SELECT id FROM line_mark WHERE marked) AND NOT deleted   ← БЕЗ user_id/сессии
  │          └─ actionsBlock(marked) :40  → <div id="actions"> + actionsPanel(marked) [views/actions.ts:49]
  │                ├─ commonTransitions(marked)  [domain/transition.ts TRANSITIONS — та же таблица, что у API]
  │                ├─ stepsPanel(marked)         [chain.ts — шаги процесса вместо переходов, когда все в процессе]
  │                └─ chainPanel(marked)         [chain.ts — задание/закупка/канбан/зона/ячейка/печать]
  │          └─ canonTableHtml(rows, {view,role,statuses,signedOriginal:false}) [views/canon-lines.ts:25]
  │               └─ projectCanonLine(row, role) [domain/canon-projection.ts:27]
  │                    └─ effectiveCell({role, actorId:'admin', columnId, status:'', authorId:null,
  │                         signedOriginal:false, lineClosed:false, documentRegistered:false, operation})  ← fabricated-контекст (P12)
  │               cell_select → vKey='marked' → value row.marked → VALUE → esc(v) = текст «true»/«false» (P01)
  │                         checkbox <input> НЕ рендерится canon-lines.ts (только <td>)
  │               delivery_term → offerCellHtml (offer-select внутри ячейки, не 59 колонка)
  └─ POST /ui/lines/:id/toggle (lines-ui.ts:119)
       ├─ exists 404 guard
       ├─ INSERT INTO line_mark (id, marked) VALUES ($1,true) ON CONFLICT (id) DO UPDATE SET marked = NOT line_mark.marked  ← без marked_by_id
       └─ return c.html(await linesPanel(operation(view), {}, roleOf(c)))   ← filters={} (P06), response=success (P05-ресайз)

POST /ui/lines/step        (lines-ui.ts:150) ──app.request('/lines/step', {method,headers:sessionHeaders,body:{dir}})──▶ API lines.ts
       └─ return c.html(linesPanel(op, {}, role))                                                                        │  (границы/журнал в API)
         ↑ результат app.request НЕ проверяется: ни status, ни body (P05)                                                  └─ отклонённый 403/409/400 → панель всё равно «как успех»

POST /ui/lines/transition  (lines-ui.ts:176) ──app.request('/lines/transition', ...)──▶ API
       └─ та же схема игнорирования ответа

POST /ui/lines/unmark      (lines-ui.ts:139) ── UPDATE line_mark SET marked=false WHERE marked  (все пользователи! P04)
POST /ui/lines/:id/offer   (lines-ui-actions.ts:149) ── app.request('/lines/:id/supply-option') ── ответ игнорируется (P05)
POST /ui/lines/supply      (lines-ui-actions.ts:70)   ── прямой SQL-write (не делегирует /lines API; отдельная копия правила supply)
POST /ui/lines/job         (lines-ui-actions.ts:30)   ── действия цепочки (job)
POST /ui/lines/import      (lines-ui-actions.ts:99)   ── импорт панели
POST /ui/lines/zone|cell   (lines-ui-warehouse.ts:30/67) ── канбан зона/ячейка
```

## Ключевые доказанные рёбра графа (что «используется», а не просто объявлено)
| Ребро | Доказательство чтения |
|---|---|
| /lines экран → linesPanel → canonLoadRows | lines-ui.ts:69 + lines-query.ts:13 (SQL прочитан) |
| loadMarked → line.mark без user scope | lines-ui.ts:29-33 (SQL прочитан; схема line_mark имеет marked_by_id, запрос его не упоминает) |
| toggle пишет без marked_by_id; unmark глобальный | lines-ui.ts:127-128, :142 |
| действия игнорируют app.request ответ | lines-ui.ts:156-162, :182-189, :159 (offer) — присваивание/await без чтения |
| действия теряют фильтры ({}) | lines-ui.ts:131,143,162,189 |
| фабричный контекст effectiveCell | canon-lines.ts:36 (status:'', authorId:null, signedOriginal:false, lineClosed:false, documentRegistered:false) |
| колонка cell_select рендерит текст, не <input type=checkbox> | canon-projection.ts:30 (vKey='marked'), canon-lines.ts:39 (esc(v) для VALUE) |
| общие переходы из таблицы domain/transition.ts | actions.ts:32-37 (`allowedFrom`/TRANSITIONS — тот же модуль, что API) |
| шаги процесса вместо переходов, когда все в процессе | actions.ts:60 (stepsPanel) + комментарий :53-59 |
| частичная доступность → toast + кнопка «снять всё» | actions.ts:83-92 |
| авторизация: roleOf из cookie; внутренний вызов куки передаёт sessionHeaders | server.ts roleOf(c), internal-call.ts:12-22 (401 по потере куки НЕ воспроизводится — P05 не про 401) |

## Не-графовые (статические) наблюдения для B1/P07
- actionsPanel возвращает `<div id="actions" data-testid="actions-panel">` (actions.ts:122) И оборачивается ещё одним `<div id="actions">` в actionsBlock (lines-ui.ts:41) → два вложенных id="actions" в DOM после перерисовки фрагмента (P07, подтверждено чтением двух строк).
- router/проекции: нет маршрута «показать выбранные строки», «снять скрытые», «выбрать все видимые», отдельного счётчика-API — только статический текст `<span data-testid="mark-count">` внутри панели.

Граница: живой прогон графа (сервер+БД+браузер) — BLOCKED_ENV (A1). Статический граф достаточен для определения первопричин B1 (см. 06/07).