# 18 · Handoff для PHASE C (функциональная диагностика) — §B11

Статус PHASE C: **PHASE_C_READY_WITH_LIMITATIONS** (не DEMO_READY / не STANDALONE_ACCEPTED / не полная приёмка ФТ/БТ / не закрытие 58 колонок — §6).

## Идентификация исполняемой версии
- HEAD: `b4a64b50827353600ee29550bd9e333dc104b2b1`, ветка `task/10-19-ui02-r4` (local==origin 0/0), fingerprint: дерево чистое (только reports/demo-01/phase-b/* untracked), защищённые контуры 0 изменений.
- Рабочий каталог: `C:\Bases1C\vitauto` (git root). Bun: `C:\Users\User02\AppData\Roaming\npm\node_modules\bun\bin\bun.exe` 1.4.4 (.bun-version 1.4.4).

## Тестовый БД-контур (сохранён для PHASE C — не останавливать, §B2.3)
- Идентификатор кластера (RUN_ID): `demo01b-20261211-2046`; процесс postgres PID 27172 (дочерний job `pwsh-4e53c7d97ab04b69`; не останавливать, пока контур нужен).
- PGDATA: `C:\Users\User02\AppData\Local\Temp\2\dsh-60ZRHl\vitauto-demo01b\demo01b-20261211-2046\pgdata` (вне исходных каталогов).
- Порт PostgreSQL: 15432 (127.0.0.1, trust, без пароля — секретов нет, в Git не писать).
- БД: `vitauto_demo01b_demo01b-20261211-2046` (создана этим запуском, не запрещённые базы). Миграции: 38/38 накатано; `db:verify` exit 0 (журнал/схема — 04/05/06).
- Безопасная передача DATABASE_URL: значение `postgresql://postgres@127.0.0.1:15432/vitauto_demo01b_demo01b-20261211-2046` не содержит пароля (trust-аутентификация контура); передавать через переменную окружения сессии, в артефактах — без пароля, в Git не коммитить (контур временный, в TEMP, не в репозитории; §B12 сампроверка: git status чист кроме phase-b).
- Переподключение одной строкой (полный вариант — 03-database-isolation-verification.md конец файла): `& 'C:\Program Files\PostgreSQL 1C\18\bin\psql.exe' -p 15432 -U postgres -h 127.0.0.1 -d vitauto_demo01b_demo01b-20261211-2046`

## HTTP-контур приложения (жив, job `pwsh-b98626f960fc4175`, PID 26668)
- Команда: `bun.exe run src/server.ts` с `PORT=18190` (штатный, src/server.ts:129), `DATABASE_URL` на изолированный кластер; старт ~20:53 MSK; лог `reports/demo-01/phase-b/evidence/app-stdout.log`.
- HTTP: `http://127.0.0.1:18190` (127.0.0.1, единственный слушатель 18190).
- Health: 200 `{"status":"ok","service":"vitauto-proto","version":"0.1.0","db":"up"}` (db на нашем кластере).
- Предупреждение: job:backup раз в 60 с пишет EPERM (spawn bun запрещён политикой сессии) — не влияет на HTTP-контур; при необходимости отключить джоб настройкой окружения (не кодом).

## Тестовые роли (без секретов в отчётах; пароли — в сиде/артефактах исполнения, не в тексте отчётов)
- admin (id 11111111-aaaa-…-1101, роль admin; вошёл; дашборд / 200), manager (…-1102; /lines 200, отметка toggle 200), storekeeper (…-1103; /lines 200 data-role=storekeeper; финансовые поля JSON — наблюдение BLK-APP-STOREKEEPER-FINANCE-06), mechanic (…-1104; есть в сиде, вход не гонялся отдельной ролью в B7 — в B7 три обязательные роли: admin/manager/storekeeper). Кто не входил: механик (не входил в B7: обязательные три покрыты).

## Состояние миграций/синтетических данных
- 38/38 (0000–0037) APPLIED (первая накатка 38 NEW; повтор идемпотентен; verify 0). line_selection: DDL 0037 подтверждён (колонки/PK/FK/индекс — 06).
- Данные: users 4 (роли 4), nomenclature 9, counterparty 5 (клиент/поставщик), warehouse 1 + warehouse_zone 11, unit 2, customer_order 1, line 1 (b0000000-…-0001, sale), line_fact/totals/view по 1; stock_move/receipt/shipment/invoice/supplier_order = 0 (happy-состояние; демо-документы НЕ подменялись — BLK-SEED-HAPPY-NO-DOCS-08).

## Доступные браузеры (для B8 при разблокировке spawn)
- Chrome: `C:\Program Files\Google\Chrome\Application\chrome.exe` (системный; 17 процессов владельца уже запущены). Playwright 1.65.0; bundled Chromium не установлен; ms-playwright только .settings; playwright.config.ts не менялся.
- Экранный скрипт готов: `reports/demo-01/phase-b/evidence/b8-browser-smoke.cjs` (1920×1080, 3 роли, таблица/чекбокс/счётчик/выход, скриншоты `evidence/screenshots/b8-*.png`). Блокер: spawn chrome.exe запрещён политикой сессии (BLK-ENV-BROWSER-SPAWN-01).

## Что можно проверять на PHASE C (§B11 перечень — операции торгового контура; НЕ исполнялись в B)
заявка (строка заказа уже в контуре: customer_order 1 / line 1), сопоставление (matching: 22 unit-тестов PASS; маршрут /unidentified + auto-mark формы есть в DOM), резерв (stock_move/receipt/shipment/invoice сейчас 0 — нужен сид документов/остатка на контуре: см. BLK-SEED…; отчёты/warehouse UI на месте), дозаказ (chain-panel: purchase/zone/ceLL кнопки + /ui/lines/step — переход по шагам делегирует /lines/step), закупка (supplier_offer: в HTML строке — select offer-b0000000… с 3 предложениями АвтооптТорг 480/520/395 ₽; supplier_order), поступление (receipt), комплектация (assembly_sheet print-link + stock_cell/zone selects), отгрузка (shipment print-link), возврат (returns-find: «Найти проданное для возврата», documents возврат). Всё — через живое приложение 18190 + изолированная БД 15432; после разблокировки браузера — b8-скрипт.

## Обнаруженные дефекты (полный реестр — 17-runtime-blockers-register.csv; кратко для C)
P2: BLK-APP-TYPECHECK-03 (5 typecheck-ошибок, не чинить в B), BLK-APP-STOREKEEPER-FINANCE-06 (финансовые поля в JSON/HTML кладовщика — ACL-семантика C), BLK-SEED-HAPPY-NO-DOCS-08 (нет товарного остатка и демо-документов на изолированном контуре — нужен сид/контур владельца для сценариев поступления/отгрузки/комплектации). P3: BLK-ENV-PSQL-PATH-02 (не блокер по §3), BLK-ENV-UNIT-DB-05 (юнит-ран на 5434), BLK-MIGRATE-FIRST-RUN-EXIT1-07 (инструментальный exit 1 первой накатки; состояние ок), BLK-ARCH-GATE-09 (2 находки лимитов), BLK-MANIFEST-TRANSCRIPTION-10 (1 hex-цифра в A-манифесте), BLK-REMOTE-COVERAGE-11 (покрытие line_selection — отдельное задание), BLK-APP-SCHEDULER-BACKUP-EPERM-12 (job:backup EPERM). P0-соблюдено: ALLOWED-CONTOUR-PRESERVED-13 (запреты §4.1 держаны; ничего не удалено/не остановлено/не перезаписано).

## Обязательные ограничения (не снимать в C без отдельного разрешения владельца)
- НЕ: src/spec-canon/ACL/бизнес-логика/исторические миграции/существующие тесты/bun.lock — изменения (дерево уже подтверждено чистым, B12).
- НЕ db:reset; НЕ scripts/r201-gate.ts; НЕ восстановление r2-runtime.test.ts; НЕ правка 0037; НЕ новые колонки; НЕ commit/push; НЕ переход к «полной матрице ACL» молча (это C-цель); НЕ остановки 5433/55432/сервисов/неизвестных процессов; НЕ удаление БД.
- Контур 15432 временный: не коммитить DATABASE_URL с кредами (их нет — trust), не оставлять в Git; при завершении PHASE C — инструкция остановки только нашего PID 27172 + job (03 §B2.3).

## Первые три инженерные задачи (минимальные, вне B)
1. actors/ACL: скрывать финансовые поля (sale_price/sale_sum/rrc, группы pricing/margin_open) для storekeeper/mechanic в JSON-маршруте /lines (не только HTML-разметка) — BLK-APP-STOREKEEPER-FINANCE-06 (P2, предмет C).
2. typecheck: тип Row в src/views/lines.ts — actorMarked?; src/lines-ui-handlers.ts:12 toggleSelection не используется; сужение form.selected (64:26/66) — BLK-APP-TYPECHECK-03 (P2, не чинить в B).
3. покрытие: восстановить автоматный тест выбора строки (T02/T03/T13 дисплей, T14 без сессии) — отдельное задание после PHASE B (BLK-REMOTE-COVERAGE-11, P3) + по решению владельца сид демо-документов/остатка на доступном контуре (BLK-SEED…-08, P2 для функциональных сценариев C).

## Что доступно уже сейчас (без разблокировок)
живой рантайм 18190 (health/логин/3 роли/выбор строки/таблица cannon-58/навигация/печать-ссылки — HTTP+DOM), изолированная БД 15432 с 38 миграциями и line_selection (механизм доказан), статические проверки зафиксированы (build OK в отдельный каталог), unit 112/119 (7 падают только на отсутствующем эталоне index.html + неработающем 5434 — окружение, не приложение).