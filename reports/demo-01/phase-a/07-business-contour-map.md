# 07 · Карта архитектурных контуров (DEMO-01-A, STEP A4.2)

Полная карта контуров (24 позиции) — в `06-architecture-inventory.json` (поле `contours[]`). Ниже сводка для PHASE B.

## Карта «контур → вход → статический путь → тесты»

| # | Контур | Вход (статически) | Маршрут в routes.ts | Домен | Схема БД | Тесты | Уровень доказанности |
|---|---|---|---|---|---|---|---|
| 1 | HTTP runtime | src/server.ts | — (монтирует routes) | env/health/rate-limit/csrf/safe-write | — | health, nav-access | STATIC_MODULE_CONFIRMED |
| 2 | Авторизация/сессии | src/auth.ts, src/session.ts | через контуры | domain/access, domain/document-rights, route-rights | roles.json/acl-matrix.json | roles, security, accounts-authors, policy-roles-coverage | STATIC_MODULE_CONFIRMED |
| 3 | Маршрутизация API | src/routes.ts (58 импортов) | все контуры | — | — | api-lines, api-operations | STATIC_MODULE_CONFIRMED |
| 4 | Бизнес-движок | src/operations.ts + domain/* | operations | domain/* | schema/*.ts | auto-service | STATIC_CHAIN_CONFIRMED |
| 5 | Складские движения | src/stock.ts | stock, zones | domain/return-state | schema/stock, ref-stock | stock-contour | STATIC_CHAIN_CONFIRMED |
| 6 | Резервирование | src/reserve.ts | нет прямого импорта (внутренний) | domain/econ-plan | schema/line | seed-coverage (частично) | FILE_EXISTS_ROUTE_NOT_DIRECT |
| 7 | Заказы клиентов | src/orders.ts | orders, ordersEdit, ordersRefusal | domain/work-order-state | schema/doc | orders, order-deletion | STATIC_CHAIN_CONFIRMED |
| 8 | Заказы поставщикам | src/supplier-orders.ts | supplierOrders, supplierOrdersCard, supplierOrdersFlow, supply, supplyUi, supplyAvailable, supplyOptions, purchase | domain/supplier-order-state | schema/offer | purchase, supply-options | STATIC_CHAIN_CONFIRMED |
| 9 | Поступления | src/receipts.ts | receipts, receiptsFlow | — | schema/invoice | receipts | STATIC_CHAIN_CONFIRMED |
| 10 | Отгрузки | src/shipments.ts | shipments, shipmentsFlow | domain/shipment-state | schema/shipment | shipments | STATIC_CHAIN_CONFIRMED |
| 11 | Возвраты | src/returns.ts | returns, returnsFlow, returnsFind | domain/return-state, return-validate | schema/return | returns, returns-find, concurrency | STATIC_CHAIN_CONFIRMED |
| 12 | Номенклатура | src/unidentified.ts, imports/import-paste | unidentified (импортирован); matching НЕ импортирован в routes.ts (сканирование ТОП-60 строк) | domain/matching | schema/ref, ref-auto, brand | matching, unidentified(-ui), query-param-consistency | UI_EXISTS_SERVER_OP_NOT_ESTABLISHED (matching); STATIC_CHAIN (unidentified/import) |
| 13 | Сопоставление | src/matching.ts | см. 12 | domain/matching | schema/ref | unit/integration matching | FILE_EXISTS_ROUTE_NOT_DIRECT |
| 14 | Рабочее место (ARM) | src/lines.ts + lines-* (8), canon-lines, views/lines.ts | lines, fields, transitions, linesUi, linesUiActions, linesBulk, linesLifecycle, importPaste | domain/canon-columns, canon-projection, cell-policy, process-map | schema/line, migrations 0030/0036/0037 | canon-arm/* (6), ui-lines, table-columns, columns-completeness, r1-canon-select | STATIC_CHAIN_CONFIRMED |
| 15 | Проекция 58 колонок | src/domain/canon-projection.ts | через lines-контур | canon-columns, canon-projection | columns.json | columns-completeness | STATIC_PRESENCE_SCANNED (см. 17) |
| 16 | ACL | src/domain/access.ts, route-rights.ts | через контуры | roles/document-rights/econ-roles | acl-matrix.json (406×15) | policy-roles-coverage, columns-rights | STRUCTURAL_AUDIT_PASS (11) |
| 17 | Документы и печать | src/print.ts / print-repair-routes.ts / documents-ui / invoices* | print, printRepair, documentsUi, invoices, invoicesFlow, invoicesUi | doc-stock | schema/doc, invoice | print, print-repair, documents-ui | STATIC_CHAIN_CONFIRMED |
| 18 | Аудит | src/audit-api.ts | auditApi | audit.ts, audit-line | schema/audit, migrations 0028/0033/0034 | audit, journal-integrity | audit-api STATIC; audit-ui FILE_EXISTS_ROUTE_NOT_DIRECT |
| 19 | Автосервис | src/work-orders*.ts (6) | workOrders, workOrdersFlow, workOrdersStatus, workOrdersParts, workOrdersCancel, workOrdersHistory | domain/work-order-state, od-arm-contract | schema/work, job | repair, auto-service | STATIC_CHAIN_CONFIRMED |
| 20 | Автопарк | src/fleet*.ts (5) | fleet, fleetUi, fleetCardPage, fleetMissingPage, fleetCard | domain/fleet-state | schema/fleet, ref-auto | fleet, e2e documents | STATIC_CHAIN_CONFIRMED |
| 21 | WebSocket | src/ws-hub.ts | не импортирован в routes.ts (инициализация server.ts не прослеживалась) | — | — | ws-hub, ws-upgrade-guard, ws-bun | FILE_EXISTS_ROUTE_NOT_DIRECT |
| 22 | Резервное копирование | scripts/backup*.ts, src/jobs-backup.ts | package.json backup/backup:verify/backup:restore | — | pg_dump (отсутствует) | backup, backup-env | STATIC_MODULE_CONFIRMED |
| 23 | Миграционная инфраструктура | db/migrate.ts, db/reset.ts, db/seed*.ts, scripts/migration*.ts | db:* скрипты | — | 38 миграций, 13 schema | migration-integrity, migration-reset-preflight, schema-db, unit/schema, verify-schema-parser | STATIC_INVENTORIED |
| 24 | Тесты/приёмка | tests/** (108), e2e/** (13), tools/canon-arm-audit (29), tools/canon-baseline/verify-baseline.ts | test:* / e2e* | — | — | см. 08 | INVENTORIED |

## A4.3 Статические цепочки — сводка

- `STATIC_CHAIN_CONFIRMED` (12): склад, заказы, поставщики, приёмки, отгрузки, возвраты, ARM/строки, печать/документы, автосервис, автопарк, HTTP runtime, права/авторизация (на уровне модулей: UI-файл + импорт маршрута + домен + схема).
- `FILE_EXISTS_ROUTE_NOT_DIRECT` (5): matching/matching-routes, reserve, audit-ui, ws-hub, jobs-run — маршрут в routes.ts не найден при сканировании импортов; возможна инициализация из server.ts (не прослеживалось; runtime не проверялся).
- `ROUTE_EXISTS_BUT_NO_UI` (0): для всех импортированных контуров есть src/views/*.ts.
- `UI_EXISTS_BUT_SERVER_OP_NOT_ESTABLISHED` (1): audit-ui.ts / scheduler.ts / jobs-run.ts — серверная операция из server.ts не прослежена статически.
- Runtime PASS не присваивался нигде (только статическая достижимость).

## Для PHASE B

12 контуров с подтверждённой статической цепочкой — приоритет браузерного/HTTP smoke; 5 контуров «файл без прямого маршрута» — проверить инициализацию в server.ts перед PHASE C; matching — отдельный пункт (маршрут сопоставления не найден в routes.ts на уровне статического импорта).