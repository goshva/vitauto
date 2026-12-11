# 19 · Реестр исторических вердиктов (DEMO-01-A, STEP A8.1-A8.3)

## Присвоенные фактически vs перечисленные как неприсвоенные

| Вердикт | Присвоен? | Источник | Классификация применимости |
|---|---|---|---|
| DEMO_NO_GO | **ДА** | reports/pre-demo-final/08-final-go-no-go.md (SHA 0b0b3d5…, master) | HISTORICAL_ONLY (линия pre-demo, SHA нет в текущей истории) |
| CANON_BASELINE_VERIFIED_WITH_LIMITATIONS | **ДА** | reports/canon-arm-ui02-r6-a/15-final-acceptance.md | канон-часть STATICALLY_CONFIRMED сегодня (BV-04 9/9, BV-15, exit 0); дерево/runtime RELEVANT_RECHECK_REQUIRED |
| CANONICAL_ARM_INTEGRATION_RESTORED | **ДА** | reports/canon-arm-integration/10-final-verdict.md | SUPERSEDED_BY_NEWER_EVIDENCE (HEAD 1ed561c поверх той эпохи) |
| TEST_INTEGRITY_NOT_ACCEPTED | **НЕ присвоен** — фактически присвоен противоположный TEST_INTEGRITY_ACCEPTED | reports/admin-ux-r2-01/05-final-verdict.md | BASELINE_IDENTICAL: BASE_SHA = текущий HEAD 1ed561c, рабочее дерево совпадает (тот же набор 13 файлов) |
| R6_B_READY_WITH_LIMITATIONS | **ДА** (переходный R6-A §J) | 15-final-acceptance.md §J | SUPERSEDED_BY_NEWER_EVIDENCE (текущая задача — DEMO-01-A) |
| TARGET_RUNTIME_58_VERIFIED | **НЕ присвоен как runtime-факт** (58 live не доказано; классификатор 5-статусный PARTIAL, окно H BLOCKED) | migration-and-ui02/16 + r6-a | NOT_VERIFIED (runtime); SOURCE_UNAVAILABLE (полное доказательство отсутствует) |
| STANDALONE_ACCEPTED | **НЕ присваивался** («не заявлялся») | migration-and-ui02/16 | NOT_ASSIGNED; фактический вердикт той сессии — REPOSITORY_RECOVERY_PARTIAL / UI02 NOT_ACCEPTED |
| FIX_SPRINT_1C (спринт не завершён) | ДА (не формальный приёмочный вердикт) | fix-sprint-1c/06 | HISTORICAL_ONLY |
| FIX_SPRINT_1D NO-GO | ДА | fix-sprint-1d/06 (6f98882c…) | HISTORICAL_ONLY |

## A8.2 Паспорта (сжато; полные строки — 19-historical-verdicts-register.csv)

- У каждого вердикта зафиксированы: ID, источник-файл, дата эпохи, проверяемый SHA (где указан), рабочее дерево, критерии, фактический результат, ограничения, изменения проекта после проверки.
- Сквозной идентификатор непрерывности: `bun.lock` SHA-256 `D6486B8A…` совпадает в R6-A-верификаторе (BV lock check), в migration-and-ui02 (C-якорь) и в текущем файле — evidence якоря baseline между эпохами.
- Текущий HEAD `1ed561c…` = BASE_SHA вердикта R2-01 TEST_INTEGRITY_ACCEPTED → этот вердикт единственный, чья базовая линия в точности совпадает с текущей проверяемой (те же 13 изменений дерева).

## A8.3 Применимость

- Ноль необоснованных переносов PASS: 1015 тестов / 83 e2e / 3 прогона маршрута из pre-demo — исторические прогоны других эпох (другие SHA/ветки), не объявлены текущим успешным прогоном; сборка той эпохи ≠ доказательство текущего запуска.
- Runtime PASS не присваивался ни одному вердикту на основании статики.
- Единственная «идентичная» линия — R2-01 (тот же HEAD и то же дерево): BASELINE_IDENTICAL для самого baseline; его typecheck=1/unit=1 FAIL остаются открытыми фактами, не перенесёнными как «пройдено».

## Критерий A8

`PASS` — исторические и текущие результаты разделены; присвоенные и неприсвоенные вердикты установлены из фактических файлов (не из списка задания); переносов PASS между версиями не сделано.