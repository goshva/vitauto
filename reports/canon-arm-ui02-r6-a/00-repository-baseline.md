# 00 — Baseline репозиториев (R6-A Gate A)

## A. Состояние целевого репозитория (факт)
- Ветка `task/10-19-ui02-r4`; HEAD `5bc6e296c43f54c053a87b19f83d81437bbb6478` (2026-12-09T21:33:05+03:00, seed-arm снимок R7.2-C1, коммит на 1 впереди `origin/task/10-19-ui02-r4` = `49cb068…`, позади 0).
- Рабочее дерево до записи артефактов R6-A: `git status --porcelain=v1` пуст, `git diff --stat`/`--cached --stat` пусты, untracked нет, merge/rebase/cherry-pick отсутствуют.
- Канон-базлайн коммит `65967d0bc09a1c306336b858756d0ebdbb62e0df` (2026-12-06T22:47:37+03:00): «standalone: initial identical tree of /proto (BASE_SHA e2a17c6…); parity MISSING=0 CONTENT=0 UNEXPECTED=0».
- `git hash-object spec/canon/*.json == git rev-parse HEAD:spec/canon/*.json` для всех 9 файлов → замороженный канон не имеет незакоммиченных правок в целевом дереве.

## B. Исходный канон (факт)
- Репозиторий `C:\Bases1C\vitauto1c`, remote `git@github.com:goshva/vitauto1c.git`, ветка `task/task-10-17`, HEAD `842b1883e605590851bc3ab36116ab6947dbc7f0` (2026-12-08T19:48:21+03:00). История доступна.
- `git cat-file -t e2a17c6156d51661236163b5a0b60c9e9b4db7e5` = commit (существует; в ветке task/task-10-17).
- Канон-файлы источника: `proto/spec/canon/*.json` (9 файлов). Blob SHA-1 каждого HEAD-источника совпадает с blob SHA-1 HEAD-цели (9/9): `columns 2f897f69…`, `processes 2a7afeba…`, `statuses a989e024…`, `roles b67a0b9f…`, `acl-matrix 80f90b40…`, `documents a3eecde6…`, `_census-control a2a42f20…`, `source-manifest 9948c7c2…`, `unresolved 2690aab1…`.
- Прямая проверка для columns.json: blob `e2a17c6:proto/spec/canon/columns.json` == blob цели HEAD == `2f897f69…` ⇒ байт-равенство замороженного канона относительно заявленного BASE_SHA переноса.
- Ограничение: SHA-256 рабочего дерева источника (например `proto/spec/canon/columns.json` = `ea38cd2d…`, размер 203585) расходится с blob HEAD источника (209883) — незакоммиченные правки канона в рабочем дереве источника. Источником «текущего канона» для сверки служит КОММИТ (e2a17c6/HEAD источника), не рабочее дерево (правило B1: свежий README/дерево не безусловный канон). В `01-canon-fingerprint.json` зафиксировано; в `03` — DRIFT-003 SOURCE_UNAVAILABLE.

## C. Происхождение standalone (доказательства, не родство Git)
- `STANDALONE_PROVENANCE.md` (SHA-256 `57ada784…`, 672 байта, blob `7d840c63…`): source goshva/vitauto1c task/task-10-17, путь /proto, BASE_SHA e2a17c6156d51661236163b5a0b60c9e9b4db7e5, HEAD на извлечении 86a32ccaf14da3bc7da1ab384efeb8874af6cbe7, дата 2026-12-06T22:45:07+03:00, метод git ls-files tracked-only, proto/ снят в корень, исключены .env/node_modules/.tmp/backups/dist/.git/.DS_Store; без Go/Vite/parent .git.
- Субъект коммита 65967d0: «parity MISSING=0 CONTENT=0 UNEXPECTED=0; provenance goshva/vitauto1c task/task-10-17, source path /proto; no node_modules/.env/Go/Vite/parent .git».
- source-manifest.json (10.16-A2, base_sha=e8eaf393, branch=master) — более ранний срез исторической переписи, НЕ отменяет актуальный BASE_SHA (не переписывается; см. реестр 04 AUDIT-PROV-001).
- `refs/remotes/legacy` целевого репозитория — локальный путь `C:/Bases1C/vitauto1c/vitauto-standalone` (НЕ Git-родство; историческая справка). Отсутствие общей Git-истории не является доказательством неправильного переноса (A3 допускает доказательство отчётами/контрольными суммами/сопоставлением файлов).

## D. Состояние рабочего дерева — известно и чисто (до записи артефактов). После записи — только разрешённые пути G2: `reports/canon-arm-ui02-r6-a/*`, `tools/canon-baseline/*` (плюс gitignored `.tmp/`, `logs/`). Проверка G1 — в `13-change-scope-verification.json`.

## E. Gate A
- целевой SHA зафиксирован (5bc6e29; канон-базлайн 65967d0; origin 49cb068 — расхождение 1 коммит вперёд, без «тихих» изменений) — PASS
- источник канона идентифицирован (URL/ветка/SHA/путь blob-равенство 9/9) — PASS
- состояние рабочего дерева известно (пусто до записи; после — только разрешённые пути) — PASS
- происхождение standalone подтверждено доступными доказательствами (документ + субъект коммита + 9/9 blob + parity MISSING/CONTENT/UNEXPECTED=0) — PASS
- скрытые изменения baseline отсутствуют (hash-object == HEAD blob; diff пуст) — PASS

Gate A: **PASS** (доказательства в этом файле и `00-repository-baseline.json`).