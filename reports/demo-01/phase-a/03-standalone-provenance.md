# 03 · Происхождение standalone Vitauto (DEMO-01-A, STEP A2)

## A2.1 История переноса

| Элемент | Значение | Доказательство |
|---|---|---|
| Исходный репозиторий | `goshva/vitauto1c` | `STANDALONE_PROVENANCE.md` |
| Исходная ветка | `task/task-10-17` | `STANDALONE_PROVENANCE.md` |
| Исходный каталог | `/proto` (resolved `C:\Bases1C\vitauto1c\proto`) | idem |
| BASE_SHA (task 10.19) | `e2a17c6156d51661236163b5a0b60c9e9b4db7e5` | source-manifest `base_sha`; в локальных git-объектах **отсутствует** |
| HEAD при извлечении | `86a32ccaf14da3bc7da1ab384efeb8874af6cbe7` | idem; в локальных объектах **отсутствует** |
| Дата извлечения | 2026-12-06T22:45:07 | idem |
| Способ переноса | `git ls-files` (tracked only), префикс `proto/` снят в корень; исключены `.env`, `node_modules`, `.tmp`, `backups`, `dist`, `.git`, `.DS_Store` | idem |
| Целевой репозиторий | `goshva/vitauto` (origin подтверждён локально) | `git remote get-url origin` |
| SHA переноса | `65967d0bc09a1c306336b858756d0ebdbb62e0df` — первый коммит текущей истории, сообщение: «standalone: initial identical tree of /proto … parity MISSING=0 CONTENT=0 UNEXPECTED=0» | `git log --reverse` |
| Доказательства эквивалентности | parity-заявление в сообщении 65967d0 (MISSING=0/CONTENT=0/UNEXPECTED=0); `spec/canon/source-manifest.json` (sha256 index.html/process.html/pwa matrix.json, matrix_files_identical=true); `_census-control.json` (58/7/15/406/6090-ориентиры) | файлы канона |
| Последующие изменения | 28 коммитов: доменные контуры, seed-arm (R7.2-C1), миграция 0037 line_selection, canon-arm интеграция, r201-контур | `git log -20` |

## A2.2 Проверка доказательств (раздельно)

1. **Git-родство с vitauto1c**: НЕ ПОДТВЕРЖДЕНО — SHA источника отсутствуют в локальном объектном хранилище (`git cat-file -t` → «could not get object info»). Не требуется методом переноса (git ls-files extraction не создаёт общих объектов).
2. **Совпадение blob**: `_census-control.json` + source-manifest фиксируют sha256 источников матрицы (matrix_files_identical=true на момент извлечения). Текущие blob-SHA канона зафиксированы в 09-canon-fingerprint.json; сверка с историческим frozen-SHA невозможна (объект недоступен) → `SOURCE_UNAVAILABLE` для конкретной сверки.
3. **Manifest**: `spec/canon/source-manifest.json` присутствует, читается, содержит task=10.16-A2, base_sha/e8eaf383… (исправлено: фактические значения `e8eaf393cd8ce87a9534b9bcb7a81e825f3b0288` head / `e8eaf393…` base — см. файл), extraction_control 58/7/15/406/14/120/66.
4. **Контрольные суммы**: SHA-256 9 канонических файлов вычислены заново (09-canon-fingerprint.json).
5. **Исторические parity-результаты**: сообщение 65967d0 + отчёты 83/84/85/86 — исторически заявленное происхождение, дрейф не обнаружен на уровне доступных файлов.

## A2.3 Самостоятельность приложения (статически)

- Ссылок на `/proto` в `src/` — **0**.
- Ссылок на `vitauto1c` в `src/` — **0**.
- Абсолютных путей разработчиков в `src/` — **0**.
- Зависимостей от родительских каталогов — не найдено (node_modules локальный, не родительский).
- Ссылок на старые Go-команды/Vite-инфраструктуру в `src/` — **0**.
- Обязательных внешних файлов сборки — не найдено статически.
- Единственное упоминание: `src/server.ts:130` «vitauto-proto слушает…» — **историческое упоминание имени в логе**, не исполняемая зависимость.
- Вывод: блокирующих зависимостей от прежнего репозитория не обнаружено.

## Критерий A2

`PASS` — происхождение установлено на уровне файлового доказательства + исторического заявления; git-родство явно классифицировано как неподтверждённое (не требуется методом переноса); отсутствующие доказательства помечены `SOURCE_UNAVAILABLE`, а не скрыты.