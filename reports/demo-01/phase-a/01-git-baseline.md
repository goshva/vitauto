# 01 · Git baseline (DEMO-01-A, STEP A1)

## A1.1 Идентификация версии

| Показатель | Факт |
|---|---|
| Git root | `C:/Bases1C/vitauto` (совпадает с рабочим каталогом; `git rev-parse --show-toplevel`) |
| HEAD SHA (полный) | `1ed561c6eff2a9dfdb0ed0c369764fa4a00e9c64` |
| HEAD SHA (короткий) | `1ed561c` |
| Дата последнего коммита | 2026-12-11 10:02:50 +03:00 |
| Автор | Your Name <you@example.com> (placeholder-идентичность, автоматические коммиты) |
| Сообщение | `Automated commit: 2026-12-11 10:02:50` |
| Глубина истории | 28 коммитов |
| Первый коммит | `65967d0` — «standalone: initial identical tree of /proto (BASE_SHA e2a17c6156d51661236163b5a0b60c9e9b4db7e5); parity MISSING=0 CONTENT=0 UNEXPECTED=0», 2026-12-06 |
| Текущая ветка | `task/10-19-ui02-r4` (НЕ detached) |
| Upstream | `origin/task/10-19-ui02-r4` |
| Локальные ветки | `task/10-19-ui02-r4` |
| Remote-tracking | `origin/HEAD -> origin/task/10-19-ui02-r4`, `origin/task/10-19-ui02-r4`, `legacy/HEAD -> legacy/migration/vitauto-standalone`, `legacy/migration/vitauto-standalone` |

## A1.2 Удалённый репозиторий

- URL origin: `https://github.com/goshva/vitauto.git`.
- `git ls-remote --symref origin HEAD` и `git ls-remote origin`: **недоступны** — `SEC_E_NO_CREDENTIALS (0x8009030e)` (нет credential helper/сетевых учётных данных в песочнице).
- Классификация: `REMOTE_NOT_VERIFIED`. Это ограничение окружения, не FAIL локального baseline.
- Локальный remote-tracking SHA `origin/task/10-19-ui02-r4` = `1ed561c6eff2a9dfdb0ed0c369764fa4a00e9c64` == HEAD.

## A1.3 Сравнение локального и удалённого состояния

- Локальный HEAD == локальный remote-tracking (`0 0` по `git rev-list --left-right --count HEAD...origin/task/10-19-ui02-r4`).
- Расхождения истории между локальной и remote-tracking веткой нет.
- Фактический удалённый SHA GitHub: **не установлен** (сеть/credential недоступны).
- Итоговая классификация: `SYNCED` по локальным объектам + `REMOTE_NOT_VERIFIED` на уровне GitHub.

## A1.4 Рабочее дерево

- Состояние: **не чистое**. staged = 0; unstaged = 13; untracked = 0.
- unstaged diff SHA-256: `034357FF277E3E5E9C6A16C176691C879B1936DB2F1AA5BABE55B1B681C3957A` (94 574 байта).
- staged diff SHA-256: пустой (нет staged-изменений).
- Категории: `r2-runtime.test.ts` = TEST (удаление, внешнее); 12 файлов `reports/admin-ux-r2-01/*` = REPORT (владелец, рабочий R201-контур); `scripts/r201-gate.ts` = BUILD (инструмент гейта).
- Незакоммиченные изменения НЕ входят в прикладное проверяемое состояние (src/, db/, spec/canon/ не затронуты — подтверждено merkle-отпечатком защищённых каталогов).
- Итог: HEAD SHA ОДИН недостаточен; идентификатор baseline = `HEAD + unstaged_diff_sha256 + перечень + merkle защищённых каталогов`.

## A1.5 Версия для демонстрации

- Демонстрируется **HEAD с локальными изменениями владельца** (не чистый HEAD).
- Утверждённое решение владельца о конкретной демонстрируемой версии отсутствует в доступных материалах → агент версию НЕ выбирал.
- Локальная версия совпадает с `origin/task/10-19-ui02-r4` по remote-tracking; фактическое отличие от GitHub не подтверждено и не опровергнуто.

## Критерий A1

`PASS` — проверяемое локальное состояние однозначно идентифицировано (HEAD + fingerprint рабочего дерева + remote-tracking сверка); недоступность GitHub зафиксирована как ограничение, не как FAIL.