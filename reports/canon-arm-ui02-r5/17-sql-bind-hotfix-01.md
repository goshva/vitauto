# 17 — TASK 10.19-UI.02-R6-HOTFIX-01: SQL-параметр биндинг (HTTP 500 на входе админа)

## Этап A — локализация (факт, измерено)
- git rev-parse HEAD (до фикса) d4382ee47… ; ветка task/10-19-ui02-r4; дерево чисто кроме ?? dist/ (в индекс никогда не входил). Root C:/Bases1C/vitauto — совпал.
- Источник ошибки воспроизведён математически исполнением композиции запроса (не регэкспом):
  `canonLoadRows` (src/lines-query.ts:48-56, внесён восстановительным патчем 10.19-03, blob e527492) копировал паттерн `loadRows` (baseline 65967d0: `replace('%LIMIT%', `$${params.length}`)` — корректный, `$` на месте, canon-функции в 65967d0 НЕТ), но при портировании потерян `\$` в заполнителе:
  `const sql = LIST_SQL.replace('%WHERE%', where).replace('%LIMIT%', `${params.length}`)` → LIMIT становился ЛИТЕРАЛОМ «limit N», а массив параметров по-прежнему получал push(limit) → значений N+1, слотов SQL N.
- GET /lines после redirect входа (login POST ставит куку → не SQL; первая загрузка АРМ вызывает linesPanel→canonLoadRows('sales',{}) ещё ДО строчного рендера): дефолтные фильтры = только `operation='sale'` → WHERE 1 слот (`$1`), pushed limit → 2 значения ⇒ точное продакшн-сообщение «bind message supplies 2 parameters, but prepared statement "" requires 1» (pg-pool index.js:45) — совпадает ID-for-ID с логом владельца (d5f7fe8e…). HTTP 500 локализован на ЗАВЕРШЕНИИ POST (не авторизация): авторизация не падала; сам SQL-ошибка — маршрут /lines после redirect.
- Место подтверждено сравниением blobs: git show e527492:src/lines-query.ts — canon-строка БЕЗ `$`; loadRows тем же blob С `$` (расхождение копии = первопричина); baseline 65967d0 loadRows корректна, canon отсутствует.
- Другие append-limit сайты (audit-ui, orders, receipts, returns, shipments, stock, supplier-orders, lines.ts LIMIT/OFFSET свой `$` — не тот же класс; проверка `%LIMIT%`-шаблона в работу дереве: остаётся единственный LIST_SQL — теперь вставка всегда `$N`).

## Этап B — исправление (адресно, без запрещённых приёмов)
1. Один источник правды: экспортированная чистая `composeListQuery(operation, filters, limit)` (правильная вставка `limit $${params.length}`), `canonLoadRows` и `loadRows` вызывают её (удалена дублированная повреждённая копия — невозможность повторного расхождения класса).
2. Второй параметр НЕ удалён вслепую: `limit` имеет назначение (LIMIT-число на последнем слоте `$N`, значение после WHERE-параметров); согласованность восстановлена `\$` префиксом, фиктивный `$2` не добавлялся, конкатенации строк нет, ACL/роль-фильтрация нетронуты (роль — канальная санитизация, не SQL-параметр), исключение не подавлено, пустая таблица не возвращается вместо ошибки.
3. Ветви динамического формирования: матрица 13 комбинаций ×4 роли = 52 композиции проверены исполнением (все: supplied===required, слоты последовательны): пустые фильтры / продажи / закупки / status / number / name / article / plate / dateFrom+dateTo / qtyFrom+qtyTo / marked / comment / комбинированный (все части). Роли SQL не трогают (прогон каждой ролевой меткой — инвариант исполнения).

## Этап C — воспроизводящий тест (доказывает падение на исходнике и прохождения после)
tests/lines/query-param-consistency.test.ts (55 тестов, exit 0; 0 новых fail — 3 preexisting provenance baseline, см. 09):
- «падение на исходнике»: реплика дефектной канон-строки байт-в-байт из blob e527492 (та же композиция, тот же `params.push(limit)`, тот же `replace('%LIMIT%', `${params.length}`)` БЕЗ $) исполняется честно — checker возвращает mismatch=TRUE supplied=2 required=1 (буквально продакшн-сообщение). Это выполнение композиции запроса, не регэксп по исходнику.
- после фикса: исправленная composeListQuery та же ветка → mismatch=FALSE 2v2, sql содержит «limit $2», params ['sale',100].
- матрица ветвей 52×0.
- каноническая защита класса регрессий: строка со «сломанным `$`-префиксом НЕ должна возвращаться; canonical-вставка с префиксом ДОЛЖНА присутствовать (читает src файл; is-file, не регэксп по композиции — это отдельный файловый шнурок, основной тест — исполнение композиции).

## Этап D — техническая проверка (факт, измерено пост-фикса)
- bun run typecheck 0 / lint 0 / build 0 (server.js 1.54 MB / 348 модулей).
- bun test tests/canon-arm tests/lines tests/ws tests/jobs tests/canon → 175 run, 4 fail = 3 baseline provenance (A3-артефакт отсутствует, baseline-факт 09) + 0 новых; пакет canon-arm/lines/ws/jobs 171 pass/0 fail (R6 suite 55/0).
- тесты этапа D «bun test tests/canon-arm» — старые: 6 unit + 22 регистрация exit 0 (маркеры PURE/ROUTE как в 03).
- DATABASE_URL отсутствует в окружении агента → живое исполнение SQL (предпочтительно заданием) НЕ выполнялось этим хостом: Пароль/кред не угадывался (запрет). Реальные запросы через PostgreSQL — владелец, инструкция ниже. Runtime PASS НЕ объявлен.

## Этап E — инструкция владельцу (PowerShell уже настроен; коем запускал сервер)
Выполнить после старта 55432 и DATABASE_URL (кред локально, в чат не выводится):
```powershell
$env:DATABASE_URL="<127.0.0.1:55432/ui02_final_ui02r1, единственная переменная процесса, пароль заполняется локально>"
bun run test:unit          # tests/lines/query-param-consistency 55/0
bun run db:verify          # exit зафиксировать до входа
bun run build
bun run src/server.ts      # PORT=18194
# браузер: страница авторизации → демо-вход → /lines (продажи) /lines?view=purchases →
# HTTP 500 отсутствует; трасса d5f7fe8e-3cf0-437d-bc16-f8c7ebb5aed5 не воспроизводится.
# живой подтверждённый запрос (явный кред, НЕ угадывание):
psql "..." -c "PREPARE p1(text) AS select * from line_view where operation=$1; EXECUTE p1('sale'); DEALLOCATE p1;"
```

## Связь с коммитом
- fix коммит (явный список, dist/.tmp не в индексе): src/lines-query.ts (composeListQuery + 2 потребителя), tests/lines/query-param-consistency.test.ts (репро), reports/canon-arm-ui02-r5/17-sql-bind-hotfix-01.md.
- Реестр: 10.19-03 0738ff8 (baseline архив-восстановления) + d4382ee (R5 отчёты) + этот коммит; openapi/канон/миграции/история не трогались R6; push не выполнялся (владелец).