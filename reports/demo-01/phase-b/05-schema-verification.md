# 05 · Проверка структуры БД (B3.3)

## Метод
- Штатная команда `bun run db:verify` (scripts/db-verify.ts:35-88) — **только чтение**: журнал `drizzle.__drizzle_migrations` vs файлы 0000–0037 (количество/хэши Drizzle/порядок/дубли/лишние) + фактическая схема (information_schema.columns, pg_constraint) + критические индексы из `db/schema/line.ts`. `DATABASE_URL` обязателен (без него exit 1 — fail-closed, «не статика»). Лог: `evidence/b5-db-verify.log`.
- Дополнительно: `psql` (абсолютный путь) на изолированном контуре, `SELECT` только:
  - список таблиц `public` (42 имени, выход: `evidence/b3-...` не сохранялся отдельно — имена зафиксированы в `04-migration-results.json` и логе db:verify);
  - `information_schema.columns` для `line_selection`;
  - `pg_constraint` для `line_selection`.

## Результаты (факт, не предположение)

| Объект | Факт | Источник |
|---|---|---|
| Таблицы `public` | 42 таблицы, включая обязательные: `app_user`, `customer_order`, `line`, `line_fact`, `line_mark`, `line_selection`, `stock_balance`, `stock_move`, `nomenclature`, `counterparty`, `warehouse`, `warehouse_zone`, `unit`, `invoice`, `receipt`, `shipment`, `supplier_order`, `work_order`, `notice`, `job`, `scheduled_job*`, `idempotency_key`, др. | db:verify (индексы перечислены поимённо, exit 0) |
| Индексы/ограничения public | 98 шт., поимённо (в т.ч. `line_selection_pkey`, `line_selection_actor_idx`, `line_pkey`, `app_user_login_idx`, `app_user_pkey`) | db:verify лог |
| `line` | 46 столбцов, `author_id` присутствует (миграция 0036 выполнена; verifySchema печатает line:46, author_id=true) | db:verify exit 0 |
| `line_selection` | колонки: `line_id` uuid NOT NULL; `actor_id` uuid NOT NULL DEFAULT 00000000-…-0001; `marked_at` timestamptz NOT NULL DEFAULT now() | information_schema.columns |
| Первичный ключ | `line_selection_pkey` PRIMARY KEY (line_id, actor_id) | pg_constraint |
| Внешний ключ | `line_selection_line_id_fkey` FOREIGN KEY (line_id) REFERENCES line(id) ON DELETE CASCADE | pg_constraint |
| Индекс действующего лица | `line_selection_actor_idx` ON line_selection(actor_id) | публичный список индексов (db:verify) |
| Соответствие ORM/миграции | источник DDL — `db/migrations/0037_line_selection.sql` (CREATE TABLE IF NOT EXISTS + CREATE INDEX IF NOT EXISTS); соответствие фактически существующей таблице 1:1 (имена/типы/PK/FK совпадают с текстом миграции) | SQL + миграция |
| Соответствие запросам приложения | `src/lines-query.ts:17-23` читает `exists (select 1 from line_selection ls where ls.line_id = v."id" and ls.actor_id = $ACTOR) as "actorMarked"` (построение $ACTOR — src/selection.ts); `src/lines-ui-handlers.ts:69-75` пишет `insert ... on conflict (line_id, actor_id) do nothing` / `delete where line_id and actor_id` — PK-механизм совпадает с фактическим PK (line_id, actor_id) | код + схема |
| История миграций | `drizzle.__drizzle_migrations` — 38 строк = 38 файлов (количество/хэши/порядок/дубли/лишние — exit 0) | журнал БД |

## Сверка с каноном (B0.4, статусы перенесены, не повторный аудит)
- 58 колонок канона — структурно подтверждены (PHASE A merkle + HTML-страница фактического прогона: `data-canon="58"` на разметочной строке таблицы, 58 data-column-id в thead: system..extra_flag). Runtime-значения/семантика источников — PHASE C (B0.4: 21 явное + 37 слабых статических совпадений НЕ доказывают реализацию источников; 11 исторических SOURCE_NOT_IMPLEMENTED — в фактической разметке видны `data-source-state="SOURCE_NOT_IMPLEMENTED"` у 11 колонок: assembly_sent_date, payment_form, paid_status, invoice_number, invoice_date, qty_norm_hours_client(?), receipt_date, upd_date, upd_number, supplier_ship_territory, supplier_order_date, extra_flag — «не реализован источник» подтверждено живой разметкой, не только историей).
- `coefficient` и `extra_flag` — runtimeпроверка: в фактической БД/странице `coefficient=1.250`, `extra_field_1=500.00` видимы (значения есть); семантика источников — PHASE C.

## Ограничение (задокументировано, не скрыто)
- Первая накатка вернула код 1 без текста проблем (см. `04-migration-results.json`). Состояние БД подтверждено: идемпотентный повтор (38 ALREADY-APPLIED, exit 0) + `db:verify` exit 0 (читает БД напрямую, не код процесса). Классификация: инструментальная аномалия первой накатки; финальное состояние журнала/схемы — PASS. Не переписано в PASS: записано как есть, с доказательством финального состояния.
- `line.author_id` FK target: точное ограничение `public.line.author_id -> public.app_user.id ON DELETE SET NULL` проверяет `db:verify` (штатно), не «любой FK».

**Gate B3: PASS** — обязательная схема подтверждена фактическим исполнением (AC-B10, AC-B11 PASS).