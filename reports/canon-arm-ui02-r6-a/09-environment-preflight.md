# 09 — Префлайт среды (R6-A Gate E-часть)

## E2. Версии и доступность (без секретов)
| Пункт | Факт |
|---|---|
| bun | 1.4.4 (`bun --version`) |
| git | 2.56.0.windows.1 |
| node | v26.13.0 (резервный рантайм; не целевой) |
| psql / pg_dump / pg_restore | **NOT in PATH** |
| PostgreSQL (службы) | postgresql-1c-18 **Running**; postgresql-1c-15 Stopped |
| Порты 5432/3000/5173/8080/443/3001 | слушающих нет (`Get-NetTCPConnection` пусто) |
| DATABASE_URL / PORT | не установлены (имена есть в `.env.example`; значения не публикуются) |
| Playwright-браузеры | не установлены (пуст `~/.cache/playwright` кроме `.settings`; пуст `ms-playwright`) |
| Каталоги | `reports/canon-arm-ui02-r6-a` + `tools/canon-baseline` созданы заданием; `logs/` gitignored (исключение `!logs/*.md`); `.tmp/` gitignored |

## E3. Исполненные безопасные проверки (не меняют данные/канон/реестры)
| Проверка | Команда | exit | Результат | Учёт |
|---|---|---:|---|---|
| lint | `bun run lint` (scripts/lint.ts) | 0 | «0 нарушений … канон без заглушек» | PASS (исполнено: executed=true, counts {violations:0}) |
| typecheck | `bun run typecheck` (tsc --noEmit) | 0 | чисто | PASS |
| пакет канона | `bun test tests/canon-arm` | 0 | 95 pass / 0 fail; pure 18 (INT-ARM 05/06/07/08/11/13/14/15 + E2/E3/E4/E5 + SV-D01/F03/G04/E03/OD-ARM-08/SV-C01); route-blocked 8 (INT-ARM 01/02/03/04/09/10/12, E1) | PASS пакета; маршрутные — BLOCKED_ENV (БД недоступна), НЕ PASS |
| unit | `bun test tests/unit` | 1 | 98 pass / **7 fail** — именованные расхождения эталон/прототип ACL (титулы: «РОЛИ расхождение названо, а не спрятано», «кладовщику эталон закрывает платёжные и маржинальные группы», «КЛИЕНТ И ПОСТАВЩИК: в эталоне есть, в прототипе нет — открытый вопрос») | FAIL с природой (предсуществующие записи дивергенции, не регрессии R6-A; тесты не ослаблены) |
| verify:architecture | `bun run scripts/arch.ts` | 1 | 14 нарушений / 244 файла | FAIL с природой (предсуществующий паттерн Gate H R5: 4/234; delta = db/seed-arm/* из 5bc6e29; не трогает spec/canon, ACL, API, UI, формулы, миграции) |

## Не исполнялись (причины — не фабриковано)
- verify:contract / verify:generated / verify:migration — генерируемые/отсутствующие артефакты: повторный прогон изменяет отслеживаемый `openapi.json` (E3 требует изолированный worktree — не создавался вне scope; контракт доказан неизменностью `git diff 65967d0 HEAD -- openapi.json` = исторические 6 строк); отсутствующие артефакты — предсуществующие A3 §6, сохранено «не фабриковать».
- test:pg / tests/integration (БД-gated) / e2e / e2e:mutation — `BLOCKED_ENV` (нет CLI БД/кредов/браузера; разрушительный reset вне scope R6-A — запрет задания).
- db:migrate / db:seed:arm --run / backup-restore — `SKIP` (запрет новых миграций и операций над prod-БД; seed-снимок R7.2-C1 существует как коммит).

## E Gate (для baseline)
Инвентаризация выполнена; доступные безопасные проверки исполнены; ограничения классифицированы. **Не означает восстановление PostgreSQL или закрытие runtime-гейтов.**