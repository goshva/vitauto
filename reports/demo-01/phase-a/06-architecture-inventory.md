# 06 · Инвентаризация архитектуры (DEMO-01-A, STEP A4)

## A4.1 Структура репозитория (фактические объёмы)

| Каталог | Назначение | Наличие | Объём (файлов) | Входные точки |
|---|---|---|---|---|
| src/ | прикладной код | да | 164 | src/server.ts |
| src/domain/ | доменные модели | да | 32 | domain/*.ts |
| src/views/ | UI-слои | да | 31 | views/*.ts |
| db/ | схема/миграции/сиды | да | 126 | db/migrate.ts, db/schema/index.ts |
| db/migrations/ | миграции | да | 38 (0000–0037) | 0000_wealthy_alice.sql |
| db/seed/ | SQL-сид | да | 4 | nodes.sql, off-process.sql, sales-history.sql, showcase.sql |
| db/seed-arm/ | ARM-сид (R7.2-C1) | да | 9 | apply.ts, happy.ts, integrity.ts |
| spec/canon/ | канон | да | 17 (9 данных + 8 tools) | columns.json, processes.json, acl-matrix.json |
| tests/ | тесты | да | 108 | tests/health.test.ts |
| e2e/ | playwright | да | 13 (11 specs) | *.spec.ts |
| scripts/ | инструменты | да | 48 | lint.ts, arch.ts, map.ts, backup*.ts, migrate-from-1c.ts |
| tools/ | аудит-контур | да | 30 | canon-baseline/verify-baseline.ts |
| public/ | статика PWA | да | 5 | app.css, htmx.min.js, icon.svg, manifest.webmanifest, registerSW.js |
| docs/ | документация | да | 22 | bt-order.md, bt-plan.md, migration.md |
| reports/ | исторические отчёты | да | 18 подкаталогов | — |

Защищённые контуры (merkle SHA-256 `630898EA…`, 428 файлов): src/, db/, spec/canon/, tests/, e2e/ + package.json/bun.lock/.bun-version — не изменены в текущем baseline-прогоне.

## A4.2 Карта контуров — кратко (полная карта в 07-business-contour-map.md)

24 контура идентифицированы (HTTP runtime; авторизация/сессии; маршрутизация; бизнес-движок; складские движения; резервирование; заказы клиентов; заказы поставщикам; поступления; отгрузки; возвраты; номенклатура; сопоставление; ARM/строки; проекция колонок; ACL; документы/печать; аудит; автосервис; автопарк; WebSocket; резервное копирование; миграции; тесты/приёмка).

## A4.3 Сквозная статическая цепочка (UI → HTTP route → Domain → DB → Projection → UI)

- **Статически подтверждено (12 контуров)**: склад, заказы, поставщики, приёмки, отгрузки, возвраты, ARM/строки (8 lines-импортов + canon-lines + projection), печать/документы, автосервис (6 work-orders импортов), автопарк (5 fleet-импортов), HTTP runtime, авторизация/права.
- **Файл существует, маршрут не установлен (5)**: matching/matching-routes (импорт в routes.ts не найден при сканировании), reserve (внутренний вызов), audit-ui, ws-hub, jobs-run. Возможна инициализация из server.ts — не прослеживалось; помечено `FILE_EXISTS_ROUTE_NOT_DIRECT`.
- **Маршрут есть, UI не найден**: 0 (для всех импортированных контуров есть src/views/*.ts).
- **UI есть, серверная операция не установлена**: audit-ui.ts, scheduler.ts, jobs-run.ts (серверная операция из server.ts не прослежена статически).
- **Только тестовая реализация**: не заявлялось на уровне контуров.
- **Runtime PASS не присваивается** — статическая достижимость ≠ запуск.

## A4.4 Тестовые контуры

108 файлов тестов (unit 11, integration 44, canon 6, canon-arm 6, business 1, concurrency 1, seed 3, architecture 4, lines 1, jobs 1, ws 1, helpers 6, health 1) + 13 e2e (11 specs + 2 setup). Подсчёт объявленных тестов не выполнялся (запуск и парсинг запрещены/не запускались) — ограничение метода зафиксировано в 08-test-inventory.json.

## Критерий A4

`PASS` — компоненты, точки входа и статические цепочки идентифицированы; объёмы каталогов зафиксированы; карта для PHASE B сформирована.