# 05 · Инвентаризация команд проекта (DEMO-01-A, STEP A3.4)

Источник: `package.json` → 35 скриптов. Прочитаны статически; **ни один не запускался** (запуск = runtime-действие, вывод не нужен для baseline).

## READ_ONLY (по назначению, без запуска)

| Команда | Назначение | Ограничение |
|---|---|---|
| `typecheck` | tsc --noEmit | исторический R6-A PASS; повтор = runtime |
| `lint` | scripts/lint.ts | исторический R6-A PASS |
| `verify:architecture` | scripts/arch.ts | исторический R6-A: FAIL (14/244 предпосылок паттерна) — требует повторного прогона в PHASE B |
| `verify:contract` | scripts/verify-contract.ts | R6-A: NOT_EXECUTED_THIS_TURN |
| `verify:generated` | scripts/verify-generated.ts | R6-A: BLOCKED_DEPENDENCY (нужен generate) |
| `verify:migration` | scripts/verify-migration-artifacts.ts | R6-A: BLOCKED_DEPENDENCY |
| `verify:nodes` | scripts/verify-nodes.ts | чтение реализации перед запуском |
| `verify:walkthrough` | scripts/verify-walkthrough.ts | чтение реализации перед запуском |
| `db:seed:arm` (`--dry-run`) | dry-run seed ARM | флаг --dry-run, но содержимое скрипта не читалось |
| `backup:verify` | scripts/backup-verify.ts | чтение реализации |

## BUILD_MUTATING (пишут файлы — запрещены в PHASE A)

`build` (dist/), `generate` (scripts/map.ts), `db:generate` (drizzle-kit generate), `openapi` (openapi.json поверх существующего).

## DB_MUTATING (требуют БД — PHASE B после изоляции)

`test:integration`, `test:pg`, `test:pg:reset`, `db:migrate`, `db:seed`, `db:seed:all`, `db:seed:arm:run`, `start`/`dev` (запуск приложения = подключение к БД).

## DESTRUCTIVE (запрещены до подтверждения принадлежности/изоляции тестовой БД)

`db:reset` (сброс), `backup:restore` (восстановление).

## BLOCKED_ENV

`e2e`, `e2e:mutation`, `e2e:ui` — Playwright CLI есть (1.65.0), но браузерные бинарники не установлены (`ms-playwright` содержит только `.settings`).

## REQUIRES_REVIEW

`dev`, `start` (долгие процессы, runtime), `test` (смешанный набор: unit + DB-тесты), `db:verify` (вероятно read-only, но реализация не читалась), `backup` (пишет файлы + зависит от pg_dump, которого нет).

## Отсутствующие отдельные команды

- `canon`: отдельной команды нет — канон-проверки = `tests/canon/*`, `tests/canon-arm/*` + `tools/canon-baseline/verify-baseline.ts` (R6-A verifier, отдельный контур).
- `business`: только файл `tests/business/auto-service.test.ts`, команды нет.
- `concurrency`: только `tests/concurrency/row-locks.test.ts`, команды нет.

## Критерий A3.4

`PASS` — названия извлечены из фактического package.json (не из предположений); классификация выполнена по статическому содержимому; опасные и недоступные помечены явно; повторные запуски запрещённых команд не производились.