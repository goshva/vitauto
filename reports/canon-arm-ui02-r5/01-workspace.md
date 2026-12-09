# 01 — Gate A: рабочее окружение (факт)

- git rev-parse --show-toplevel: C:/Bases1C/vitauto — совпадает с единственным разрешённым; остановка по отличию корня не сработала (требуемое условие выполнено).
- HEAD 0738ff8133b68ec75fc465309ed983b86eb64216 == ожидаемый BASE_SHA из задания (совпадение строковое).
- ветка: task/10-19-ui02-r4 (переключение exit 0 в 10.19-03, дерево отслеживаемых чисто, только ?? dist/ неотслеживаемый артефакт сборки — в индекс не входит).
- git diff --name-status 65967d0 HEAD -- src/ = ровно 7 канонических A (canon-auth/canon-columns/canon-projection/cell-policy/decimal/od-arm-contract/views/canon-lines — присутствовали в baseline da1da979, не изменены в этой задаче: `git diff --name-only da1da979 HEAD -- src/domain/` пуст) + 5 восстановленных M (lines.ts/lines-ui.ts/lines-query.ts/lines-fields.ts/supply-options.ts). Других src-файлов в коммитах задачи нет.
- bun 1.4.4; запись подтверждена (пробный файл create+remove).
- Ожидаемые коммиты: e527492 (fix: restore canonical ARM integration…), 0738ff8 (docs: clean-clone re-run), da1da979 (baseline), 9bcebfa. origin = https://github.com/goshva/vitauto.git (единственный); legacy = локальный путь старого репозитория (не изменялся).
- 5 восстановленных исходников присутствуют в HEAD (sha есть), 7 канонических модулей присутствуют, tests/canon-arm: 6 unit (SV-D01/F03/G04/E03/OD-ARM-08/SV-C01) — ожидаемое 6, НЕ 12; фиктивных тестов нет (счётчик в 03).
- Не переключались на другой репозиторий при инфра-ошибках (появляющаяся БД недоступность честно блокирует ветку, не переносит работу).