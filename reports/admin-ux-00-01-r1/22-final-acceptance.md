# R1 — финальная приёмка (Этап H/директива «допустимые финальные вердикты»)

**Вердикт: `ADMIN-UX-00/01-R1-RUNTIME_PENDING`** — кодовые изменения выполнены, обязательные runtime-проверки заблокированы средой (нет PostgreSQL 5434, нет браузерного контура). НЕ является разрешением переходить к следующему этапу (ADMIN-UX-02 не начинался).

## Почему не ACCEPTED (прямое требование задания)
- «Команды, зависящие от БД, выполнять только после подтверждения изоляции» — изоляция недоказуема живым прогоном (5434 ECONNREFUSED во всех попытках: _server_boot.txt, 11-verify-nodes-env.txt, 13-test-integration-env.txt). DB-зависимые прогоны классифицированы BLOCKED_ENV и НЕ засчитаны PASS.
- «Проверить реальный интерфейс администратора в браузере … 1920/1440/1280/390 … доказательства до и после» — NOT_RUN (нет браузера). Без них G17 невыполним → ACCEPTED по G19 недопустим.
- «Запрещено засчитывать BLOCKED как PASS» — выполнено: в 17-regression-results.json и ниже все такие прогоны помечены отдельно.

## Что выполнено и доказано (код, статика, артефакты)
| Gate | Статус | Доказательство |
|---|---|---|
| G01 аудит коммита | PASS (статически) | 01-commit-audit.md + _raw_commit_diff.txt (15 файлов) |
| G02 12 процессов | PASS (артефакт+unit) | 03-process-start-states.json, r1-seeds-contract (pass), 12 process-файлов перегенерированы |
| G03 mixed order | PASS (unit) | 04-mixed-order-verification.json, r1-seeds-contract B3 |
| G04 товары/услуги | PASS (unit+статик) | 05-product-service-verification.json, исходник генератора без fallback car→вид |
| G05 финансы | PASS (unit) | 06-financial-verification.json: total=6750/500, nodes total=0 устранён |
| G06 склад | PASS (аргумент) | 07-stock-verification.json (Receipt только stockQty>0; домен не тронут) |
| G07 воспроизводимость | PASS (артефакт) | 08-seed-determinism.txt exit 0, 13 файлов |
| G08 повторный сид | PASS (структура+unit) | 09-seed-idempotency.json, 10-data-preservation.json; живой прогон BLOCKED_ENV |
| G09 выбор строк | PASS (код+unit) | 11-selection-recovery.md, r1-canon-select (pass), маршруты /ui/lines/* |
| G10 изоляция пользователей | PARTIAL (код+SQL; живой BLOCKED_ENV) | 12-selection-isolation.json, line_selection, tests/integration/r1-selection-isolation (BLOCKED_ENV), Q-01 |
| G11 скрытый выбор | PASS (код + 409) | 13-hidden-selection-safety.json |
| G12 HTTP-ошибки | PASS (код) | 14-api-errors.json (step/transition проверяют res; остальные уже проверяли) |
| G13 контекст | PASS (код) | 15-context-preservation.json (filtersOfBody + hx-include; P13 литерал убран) |
| G14 ACL | PASS (код, мин. аудит) | 16-canon-acl-verification.json |
| G15 канон 58/58 | PASS (unit+r1) | r1-canon-select: 58 th, одна td cell_select; реестр не тронут |
| G16 регрессии | PASS (артефакт) | 17-regression-results.json: typecheck/build/lint/contract 0; unit R1 pass, 7 предсуществующих падений; ни одной новой регрессии (архитектура 14→ все предсуществ.) |
| G17 браузерный контур | NOT_RUN (BLOCKED_ENV) | 18-runtime-dom.json |
| G18 независимая самопроверка | PASS (директива I) | 21-independent-review.md |
| G19 исходные gates ADMIN-UX-00/01 | PARTIAL → RUNTIME_PENDING | исходные P01-P13 закрыты кодом; живые доказательства заблокированы → не ACCEPTED |

## Пункты, оставшиеся открытыми для владельца (20-owner-decisions.md)
Q-01 изоляция табов одного пользователя; Q-02 once-токен повторной отправки; Q-03 scrollTop/focus; Q-05 решение по живому стенду (этот вердикт).

## Не выполнялось
- ADMIN-UX-02 не начат (явный запрет директивы).
- Полная переработка политик редактирования (E6 явно ограничивал) — не делалась.
- Откат коммита — не делался (запрещён); изменения — только генераторы + артефакты + src-фиксы.

Итог сессии: закрывающий отчётный пакет Этап H создан (00-22 + evidence-manifest.json), артефакты прогона рядом. Финальный вердикт RUNTIME_PENDING — честный, не PASS.