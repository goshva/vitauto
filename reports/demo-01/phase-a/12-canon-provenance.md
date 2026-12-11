# 12 · Происхождение канона (DEMO-01-A, STEP A5.5)

## Источник канона

- Исторический источник колонок/ролей/статусов: `index.html#COLUMNS/#ROLES/#STATUSES` + `pwa/src/odata/matrix.json#/roles|/statuses` (каждая запись канона несёт `source_locator`, напр. `index.html:294-318`, `pwa/src/odata/matrix.json#/roles/client/...`). Зафиксировано в самих JSON (meta.source у processes.json: `process.html#NODES … + ZONES + SCENARIOS`).
- Замороженный SHA источника (из source-manifest): `e2a17c6156d51661236163b5a0b60c9e9b4db7e5` (BASE_SHA задачи 10.19) — **в локальном объектном хранилище отсутствует** (`git cat-file -t` → could not get object info). Сверка «текущий канон vs замороженный SHA источника» невозможна → `SOURCE_UNAVAILABLE` для этой конкретной сверки.
- source-manifest.json: присутствует, валиден, sha256 `BF53FE5F…`, фиксирует sha256 источников (index.html 43b886b…, process.html 17081d9…, matrix 46d3d4c…, matrix_files_identical=true, extraction_control 58/7/15/406/14/46/13/11/120/66).
- Fingerprint предыдущего аудита: `reports/canon-arm-ui02-r6-a/01-canon-fingerprint.json` (R6-A). Прогон существующего verifier (BV-04) на текущих байтах: **9/9 SHA-256 совпадают с записью R6-A** → канон не изменён с R6-A baseline (read-only доказательство на уровне байтов диска).
- Последний R6-A baseline: `reports/canon-arm-ui02-r6-a/00-repository-baseline.json` (head_sha пустой; рабочее дерево CLEAN_TRACKED на момент записи; provenance: doc/commit-subject/8×blob-identity/report/register). blob-identity запись для spec/canon/columns.json присутствует и сверка BV-13 с git HEAD blob PASS (текущий blob `2f897f6949f8570c2128a319b49544f265978c2b`).

## Пофайловая классификация дрейфа (vs R6-A fingerprint, BV-04 фактический результат)

| Файл | SHA-256 (диск) | Статус |
|---|---|---|
| spec/canon/acl-matrix.json | B3C32956… | IDENTICAL |
| spec/canon/columns.json | 0F0424E0… | IDENTICAL |
| spec/canon/documents.json | C88CDCD3… | IDENTICAL |
| spec/canon/processes.json | 78B2C96C… | IDENTICAL |
| spec/canon/roles.json | 270D37DA… | IDENTICAL |
| spec/canon/source-manifest.json | BF53FE5F… | IDENTICAL |
| spec/canon/statuses.json | ABD4F34A… | IDENTICAL |
| spec/canon/unresolved.json | 47A5C121… | IDENTICAL |
| spec/canon/_census-control.json | A50C2AD1… | IDENTICAL |

- `APPROVED_CHANGE`: не присваивался — нет доказательства утверждения владельцем изменения канона (изменений нет вовсе).
- `UNEXPLAINED_DRIFT`: 0 на уровне байтов канона (BV-04 9/9). Зарегистрированные исторические UNEXPLAINED_DRIFT (DRIFT-006/008 lifecycle/имена режимов — Q-06/Q-05 владельца) остаются в реестре R6-A как открытые вопросы владельца, не как дрейф файлов канона.
- `SOURCE_UNAVAILABLE`: сверка с замороженным SHA источника e2a17c6 (объект отсутствует); пути docs/migration/ddd/* из source-manifest отсутствуют в текущем дереве (каталога docs/migration нет — только файл docs/migration.md).
- `NOT_VERIFIED`: семантическое покрытие ACL (значения масок по статусам) — не сверялось с каждой маской.

## Критерий A5.5

`PASS` — происхождение (index.html/process.html/pwa matrix.json + source-manifest + R6-A fingerprint + blob-identity) установлено; отсутствующие доказательства (замороженный SHA, docs/migration пути) явно классифицированы SOURCE_UNAVAILABLE, не скрыты.