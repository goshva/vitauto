# 10 — Baseline тестов и инфраструктуры (R6-A)

## E1. Реестр команд (из фактического package.json; выдуманных нет)
Все команды ниже существуют в `package.json` (прочитан дословно). Требования контура: БД (DATABASE_URL), браузер (Playwright), сеть, внешние CLI.

| Команда | Назначение | Требует | Исполнено R6-A | Результат |
|---|---|---|---|---|
| lint (scripts/lint.ts) | арх-линт: без npm/node/vite/go, vite-конфигов в /proto нет, entrypoint один (server.ts), канон без заглушек | — | да | **PASS** exit 0, 0 нарушений |
| typecheck (tsc --noEmit) | статические типы | — | да | **PASS** exit 0 |
| test tests/canon-arm | пакет канона (pure+route раздельный учёт) | — | да | **PASS** exit 0; pure 18 / route-blocked 8 |
| test tests/unit | unit (9 файлов) | — | да | exit 1: 98 pass/7 fail — **именованные расхождения эталон/прототип ACL** (предсуществующие записи дивергенции, не ослаблены) |
| verify:architecture (scripts/arch.ts) | лимиты (экспорты ≤5, строки ≤200) по 244 файлам | — | да | exit 1; 14/244 — предсуществующий паттерн, delta=db/seed-arm (5bc6e29), канон/ACL/API/UI/формулы/миграции не задеты |
| verify:contract | openapi.json 75 путей, детерминизм генератора | генерирует tracked openapi.json | нет (E3-safe) | NOT_EXECUTED_THIS_TURN; исторический R5 exit 0; контракт неизменён diff 65967d0..HEAD (историч. 6 строк) |
| verify:generated / verify:migration | существование артефактов / миграции 0000–0036 | — | нет | BLOCKED_DEPENDENCY (предсуществующее отсутствие A3 §6 — не фабрикуется; миграции не изменены) |
| test:pg / test:integration / e2e / e2e:mutation | БД-целостность, маршруты, браузер | БД/креды/браузер | нет | BLOCKED_ENV (нет CLI БД в PATH; DATABASE_URL/PORT не установлены; браузеры не установлены) |
| db:migrate / db:seed:arm --run / backup:restore | миграции, seed, восстановление | БД | нет | SKIP (запреты 8/20; разрушительный reset вне scope) |

## E2. Preflight (без секретов)
bun 1.4.4 · git 2.56.0.windows.1 · node v26.13.0 (резерв) · psql/pg_dump/pg_restore **не в PATH** · службы: postgresql-1c-18 **Running**, postgresql-1c-15 Stopped · порты 5432/3000/5173/8080/443/3001 не слушаются · DATABASE_URL/PORT не установлены (имена из `.env.example`) · Playwright-браузеры не установлены · каталоги гейтированных путей: `logs/` gitignored (`!logs/*.md`), `.tmp/` gitignored.

## E3. Исполнено безопасно (не меняют данные/реестры/канон)
lint, typecheck, canon-arm пакет, unit (природа fail зафиксирована), arch — см. таблицу. Генеративные проверки не гонялись в рабочем дереве (E3: изолированный worktree/копия для генерирующих tracked-файлы не создавался вне scope).

## E5. Исторические гейты — учтены в 11-existing-gates-register.json (не перепутаны с исполненным здесь)
- Gate H baseline 65967d0 / final 0738ff8 — verify:architecture 4/234 предсуществующие; verify:contract exit 0 (75 путей); verify:generated/migration exit 1 (отсутствие A3 §6 сохранено, не фабриковано).
- Gate J/K 64: PURE 18 / ROUTE 46 BLOCKED / FAIL 0 (исторический учёт R5, раздельно от хода R6-A).
- Gate L 58: 23/10/12/11/0/2 — совпадает с фактическим повторным прогоном классификатора (не взято из отчёта).
- STANDALONE/UI.03 не объявлялись (запрет 17); TARGET_RUNTIME_58_VERIFIED не присваивалось (браузер/БД у владельца R6-B).

## E Gate
PASS baseline-смыслу: инвентаризация выполнена, доступные безопасные проверки исполнены, ограничения классифицированы (BLOCKED_ENV/BLOCKED_DEPENDENCY/SKIP с причинами; 0 фабрикаций). Не означает восстановления PostgreSQL или закрытия runtime-гейтов.