# R2-01 итоговый вердикт — TEST_INTEGRITY_NOT_ACCEPTED

- BASE_SHA / рабочее дерево: bf671bcddd6a70ca17ccb72f4574b05c5250b649 / ветка task/10-19-ui02-r4; git status: M tests/integration/r1-selection-isolation.test.ts
?? reports/admin-ux-r2-01/
?? scripts/r201-gate.ts
?? tests/helpers/test-integrity.ts
?? tests/integration/r201-test-classification.test.ts
- Изменённые файлы (после BASE_SHA): tests/integration/r1-selection-isolation.test.ts; src/миграции/канон тронуты: —
- Контур БД (живой прогон): postgres://postgres:***@127.0.0.1:5433/vitauto_r201_scratch2 — кластер 5433 достижим (live-классификация T02–T13 выполнена; схема line_selection в scratch-БД отсутствует — см. r1LiveNote)
- RED (исходный дефект на BASE_SHA): pass=3 fail=0 exit=0 → RED_PROVED
- Заглушка E3 удалена, реальный POST /ui/lines/transition + отделённый preflight (G05): true
- Недоступная БД не даёт PASS (G02): r1-contract fail=0, матрица-mech fail=0
- T01–T14 (live раннер): T01=NOT_RUN T02=NOT_RUN T03=NOT_RUN T04=NOT_RUN T05=NOT_RUN T06=NOT_RUN T07=NOT_RUN T08=NOT_RUN T09=NOT_RUN T10=NOT_RUN T11=NOT_RUN T12=NOT_RUN T13=NOT_RUN T14=NOT_RUN
- Регрессия (после): typecheck=0 lint=0 test:unit=1

Сохраняется механизм ложного PASS или обязательный критерий не выполнен — см. 02-test-classification.json / 04-regression.json.
