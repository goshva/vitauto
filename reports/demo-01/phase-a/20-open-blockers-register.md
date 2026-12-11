# 20 · Реестр прежних блокеров и ограничений (DEMO-01-A, STEP A8.4)

Перепроверены в пределах PHASE A (статические предпосылки + окружение). Статусы: RESOLVED_WITH_EVIDENCE / STILL_PRESENT / RECHECK_REQUIRED / NOT_APPLICABLE / NOT_VERIFIED.

| ID | Историческое ограничение | Статическая предпосылка сохраняется? | Доказательства устранения | Runtime-проверка | К PHASE B | Влияние | Статус |
|---|---|---|---|---|---|---|---|
| BLK-ENV-01 | psql вне PATH | да (NOT_FOUND) | нет | нужна (B.1) | да | CLI-операции БД недоступны | STILL_PRESENT |
| BLK-ENV-02 | DATABASE_URL не установлен | да (.env нет, env пуст) | нет | установка env + проверка | да (B.1/B.2) | принадлежность/изоляция БД не доказана | STILL_PRESENT |
| BLK-ENV-03 | браузеры Playwright не установлены | да (только .settings) | нет | установка браузеров | да (B.11) | e2e невозможны | STILL_PRESENT |
| BLK-ENV-04 | PostgreSQL доступ не доказан (55432 down era; 5433 scratch) | сервис 1c-18 Running; порт не слушается | нет | B.1-B.3 | да | не объявлять PASS БД-прогонам | RECHECK_REQUIRED |
| BLK-ENV-05 | typecheck FAIL (R2-01 typecheck=1) | src не менялся агентом (merkle) | нет | повторный read-only tsc опционально в B | да | открытый гейт той же базовой линии | RECHECK_REQUIRED |
| BLK-ENV-06 | arch gate FAIL (14/244; R6-A C exit 1) | скрипт существует | нет | повтор в B | да | статическая предпосылка; runtime не перепроверен | RECHECK_REQUIRED |
| BLK-ENV-07 | unit named-divergence (98/7; unit=1) | tests/unit есть | нет | повтор в B | да | не объявлять «98/7 текущим» | RECHECK_REQUIRED |
| BLK-ENV-08 | INT-ARM маршрутные BLOCKED БД | маршруты статически установлены (12 контуров); matching не найден напрямую | нет | B/C | да | статическая цепочка есть, runtime не доказан | NOT_VERIFIED (runtime) |
| BLK-ENV-09 | авторство строки | doc-author.ts, 0036/0037, 55d51ad | нет | C | C | функциональная авторство-проверка | RECHECK_REQUIRED |
| BLK-ENV-10 | отсутствующие источники колонок (11) | статическое присутствие найдено у всех 11 (метод substring отличается от классификатора) | нет | C (A7.3) | да | не объявлять дефект без сверки | COMPARISON_NOT_POSSIBLE / NOT_VERIFIED |
| BLK-ENV-11 | бизнес-противоречия открытые | 3 UNRESOLVED + БТ §2 + DEC-OWNER-03 | нет (владелец не решал в этом окне) | решение владельца | нет (владелец) | цена/коэффициент, жизненный цикл, имена режимов | OPEN_OWNER_DECISION_REQUIRED |
| BLK-ENV-12 | демонстрируемая версия не утверждена | HEAD+13 unstaged зафиксированы | нет | утверждение владельца | нет (владелец) | не выбирать версию самостоятельно | OWNER_DECISION_REQUIRED |
| BLK-ENV-13 | удалённый GitHub недоступен | SEC_E_NO_CREDENTIALS (тот же класс ошибки, что в migration-and-ui02: CLONE_BLOCKED_NETWORK) | нет | желательно | нет (не блокирует baseline) | REMOTE_NOT_VERIFIED | REMOTE_NOT_VERIFIED |

## Критерий A8

`PASS` — исторические и текущие результаты разделены; ни один PASS не перенесён без прогона; каждый блокер имеет причину/доказательство/статус и отнесение к PHASE B или владельцу.