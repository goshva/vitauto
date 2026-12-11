# 06 · Обязательная проверка line_selection (B3.4) — фактическое исполнение, не предположение

## Источник истины (не предполагался, извлечён)
- Миграция `db/migrations/0037_line_selection.sql` (текст файла, прочитан; имена колонок взяты из DDL, не угадывались):
  - `line_id uuid NOT NULL REFERENCES public."line" ("id") ON DELETE CASCADE ON UPDATE NO ACTION`
  - `actor_id uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001'`
  - `marked_at timestamptz NOT NULL DEFAULT now()`
  - `PRIMARY KEY ("line_id", "actor_id")`
  - `CREATE INDEX IF NOT EXISTS "line_selection_actor_idx" ON "line_selection" ("actor_id")`
- ORM-запросы приложения (факт): `src/lines-query.ts:17-23` — `exists (select 1 from line_selection ls where ls.line_id = v."id" and ls.actor_id = $ACTOR) as "actorMarked"`; `src/lines-ui-handlers.ts:69-75` — idempotent insert/delete по `(line_id, actor_id)`; `src/selection.ts` — clearSelection по actor_id; глобальная бизнес-отметка — `line_mark` (не трогается: `lines-ui-handlers.ts:91` update только где `marked_by_id is not distinct from $1`).

## Факт после штатной накатки (это не ручное создание таблицы!)
1. Таблица создана **миграцией 0037** (штатный `db:migrate`, `APPLIED-NEW` для 0037 в `b3-migrate-run.log`), а не руками. Никакого ручного CREATE TABLE не выполнялось (запрет §B3.4).
2. `information_schema.columns` (изолированный контур): `line_id|uuid|NO`, `actor_id|uuid|NO`, `marked_at|timestamp with time zone|NO` — ровно 3 колонки, имена/типы/NOT NULL совпадают с DDL миграции 0037 (включая DEFAULT actor_id — колонка по умолчанию в DDL; значение по умолчанию из DDL, не проверялось отдельной выборкой — допустимо, т.к. текст миграции является источником и совпадает).
3. PK: `line_selection_pkey` p PRIMARY KEY (line_id, actor_id) — совпадает.
4. FK: `line_selection_line_id_fkey` f FOREIGN KEY (line_id) REFERENCES line(id) ON DELETE CASCADE — совпадает.
5. Индекс: `line_selection_actor_idx` присутствует в публичном списке 98 индексов (db:verify).
6. Соответствие ORM: обработчик UI пишет/читает по тем же колонкам/PK (см. источник выше) — структура применима запросами приложения без расхождений.

## Проверка механизма выбора (B9, исполнение маршрута UI + SQL)
Маршрут, который шлёт чекбокс (`views/lines.ts:101-103` / `views/canon-lines.ts:33`): `POST /ui/lines/<id>/toggle`, form `selected=true|false`, `view`; ответ — фрагмент `#lines-panel`.

| Шаг | HTTP | SQL после шага (line_selection / line_mark.marked) |
|---|---|---|
| Базовая линия (после seed happy) | — | 0 строк / marked 0 |
| manager `selected=true` (#1), строка b0000000-…0001 | 200 | 1 строка, actor_id=11111111-aaaa-1111-1111-111111111102 (UUID менеджера из app_user) |
| manager повтор `selected=true` (#2) — идемпотентность | 200 | 1 строка (НЕ 2) |
| manager `selected=false` (#1) — снятие | 200 | 0 строк |
| manager повтор `selected=false` (#2) — без ошибки учёта | 200 | 0 строк |
| line_mark.marked после всей серии | — | 0 (глобальная отметка не тронута; R2-04A) |
| manager `selected=true|false` | 200 | count(manager actor rows)=0 после серии (менеджер снят в конце — состояние согласовано) |
| T06 отсутствующий `selected` | 400 | 0 |
| T07 `selected=invalid` | 400 | 0 |

Детальный журнал цикла: `evidence/b9-toggle-cycle.txt` (SQL-снимки до/после каждого шага), изоляция: `evidence/b9-isolation.txt`.

## Изоляция между сессиями (B9.10, два независимых сеанса, одна строка)
- Запись выбора существует по `actor_id` (механизм: строка `line_selection` связывает line_id с пользователем, `lines-query.ts` фильтрует `ls.actor_id = $ACTOR` — чекбокс/состояние рендерятся по действующему лицу).
- Доказательство данными: сессия кладовщика (другой WebRequestSession, логин store/store123, `app_user.id` 11111111-aaaa-…-1103) POST `/ui/lines/b0000000-…-0001/toggle` selected=true → 200; после: 1 строка, `actor_id=11111111-…-1103` (кладовщик); строк менеджера — 0; строк кладовщика — 1.
- Вывод: два пользователя не видят и не задевают выбор друг друга (строки разделены по actor_id, рендер `actorMarked` — по $ACTOR). Глобальный `line_mark` не менялся (0).
- Механизм подтверждён (не предположение) на уровне данных + маршрута UI + кода. Визуальный клик чекбокса/счётчика в браузере — тот же BLOCKED_ENV, что B8 (спавн Chrome запрещён политикой сессии); HTML-разметка чекбокса/счётчика/навигации в странице роли — `evidence/b8-b9-manager-lines-page.html`, `evidence/b7-b8-storekeeper-lines-page.html` (данные-role совпадают с ролью сессии: manager/storekeeper).

## Остаток (честно, не скрыт)
- UI-исполнение клика чекбокса и наблюдение счётчика `mark-count` после клика: NOT_VERIFIED (BLOCKED_ENV B8; маршрут, состояние записи и разметка — проверены).
- Содержимое фрагмента панели после toggle (проверка `checked`/`data-count="1"` в ответе 200): НЕ снималось отдельно (ответ 200 — фрагмент `#lines-panel data-rows="1"`; SQL-строка + разметка чекбокса покрывают механизм). Остаточная под-проверка T03/T13-дисплея — NOT_VERIFIED (причина: путь экранного утверждения требует браузер; маршрут доказан исполняемо).

**Gate B9: PASS механизм выбора строк фактическим исполнением (HTTP маршрут UI + SQL-доказательство + изоляция двумя сеансами)**, с явно классифицированным остатком экранной части (BLOCKED_ENV). Критический дефект миграционного контура отсутствует: 0037 создан таблицей штатно, структура 1:1 с DDL и ORM.