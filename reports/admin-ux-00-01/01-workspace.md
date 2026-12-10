# 01 — Рабочее пространство (ADMIN-UX-00/01 Gate A0)

## 1. Идентичность репозитория (факт, до изменений)
| Пункт | Значение |
|---|---|
| Ветка | `task/10-19-ui02-r4` |
| HEAD / BASE_SHA | `a6be88173d3bc2ef02eee5b048832e0f3ee87f99` (Automated commit 2026-12-10 08:47:15) |
| Расхождение с origin | HEAD на 1 коммит впереди `origin/task/10-19-ui02-r4` (`49cb068…`), позади 0 — как в конце R6-A; automated-коммит добавил артефакты канон-аудита R6-A |
| Рабочее дерево | чисто до начала задания (`git status --porcelain=v1` пуст, `git diff --stat` пуст) |
| Пользовательские незакоммиченные изменения | отсутствуют (нечего сохранять/stash не требуется) |
| Runtime | bun 1.4.4 (основной), git 2.56.0.windows.1, node v26.13.0 резерв |
| Remote `legacy` | локальный путь `C:/Bases1C/vitauto1c/vitauto-standalone` — НЕ Git-родство (историческая справка, см. R6-A 00) |

## 2. Что изменилось относительно базиса R6-A
Ничего в каноне: коммит a6be881 добавил только `reports/canon-arm-ui02-r6-a/*` (24 файла) и `tools/canon-baseline/verify-baseline.ts`. Файлы предмета задания (src/views/canon-lines.ts, src/lines-ui.ts и т.д.) в a6be881 не менялись. Задание запрещает предполагать неизменность состояния — поэтому BASE_SHA задания зафиксирован как `a6be88173d3bc2ef02eee5b048832e0f3ee87f99`, и все выводы привязаны к нему (проверено повторным `git status/rev-parse` в A0, 08:47).

## 3. A1 — инфраструктура (повторная фактическая проверка, 08:47–08:52)
- **PostgreSQL CLI**: `psql`/`pg_dump`/`pg_restore` вне PATH — повторно подтверждено. Служба `postgresql-1c-18` Running исторически на порту 5434; слушающих портов 5432/5434/3000/5173/8080/443/3001 в момент проверки нет; `DATABASE_URL`/`PORT` не установлены (`.env.example` содержит только имена).
- **Миграции/схема/seed/верификация**: существуют как команды (`bun run db:migrate`, `db:verify`, `db:seed(:arm)`, `verify:migration-artifacts`) — исполнение требует БД → **BLOCKED_ENV** (та же причина, что R5/R6-A: SCRAM без env-кред).
- **HTTP-сервер**: `bun run start` (src/server.ts, default port 18190) — запуск требует DATABASE_URL для app-инициализации; без БД маршруты /lines отдают 500 (исторический факт R5; живое доказательство в этом контуре отсутствует → Gate A1 = **BLOCKED** с точной причиной).
- **Авторизация admin / /lines**: маршруты существуют (server.ts:77 экран GET /lines; lines-ui.ts:113 фрагмент GET /ui/lines/panel), роль несёт `roleOf(c)` (cookie сессии). Живой прогон с авторизованным admin — БД+браузер → BLOCKED_ENV.
- **Браузерное окружение**: Playwright-браузеры не установлены (`~/.cache/playwright` пуст кроме `.settings`) → E2E-контура нет в этом ходе (Gate G16/E2E = BLOCKED_ENV; сценарии UX-T38..T42, T22 не исполнимы браузером).

## 4. Следствие по правилам задания
Отсутствие доступа к БД/браузеру не останавливает задание: A2 (статическая архитектура) и B1 (статические доказательства реестра P01–P12) исполняются по исходному коду HEAD; DB-зависимые проверки (живое воспроизведение B2, C2 изоляция двумя сессиями, D3 транзакции, G-DB/E2E контур) помечаются `BLOCKED_ENV` с точной причиной и воспроизводимой командой для владельца; функциональная приёмка НЕ объявляется (A1 Gate остаётся BLOCKED). Отдельный инфраструктурный контур не создаётся (задание: «не создавать новый инфраструктурный контур, если необходимый уже реализован») — существующий контур (служба 1c-18, .env.example DATABASE_URL) просто недоступен из этого окружения без кред.

## 5. Предметные файлы — существуют в HEAD (проверено фактически)
Все 18 компонентов A2 присутствуют: spec/canon/{columns,acl-matrix,statuses,processes,roles}.json; src/views/{canon-lines,actions,filters,ui-script,html}.ts; src/lines-ui.ts, src/lines-ui-actions.ts, src/lines-ui-warehouse.ts, src/lines-query.ts, src/lines-filters.ts; src/domain/{canon-columns,canon-projection,cell-policy,canon-auth,status}.ts. Плюс фактические компоненты «загрузка реестра» (lines-query.canonLoadRows), «выбор строк» (lines-ui.loadMarked + POST /ui/lines/:id/toggle), «хранение отметок» (line_mark, схема ниже), «массовые операции» (lines-ui-actions: supply/job/import, warehouse: cell/zone, offer), «изменение статусов» (POST /ui/lines/transition → делегирование /lines/transition), «ошибки» (problem.ts Problem/ProblemResponse), «HTMX-фрагменты» (canon-lines.canonTableHtml, actions.actionsPanel), «авторизация» (auth.roleOf, sessionHeaders внутреннего вызова).