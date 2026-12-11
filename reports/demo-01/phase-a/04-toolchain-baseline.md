# 04 · Технологический baseline (DEMO-01-A, STEP A3)

## A3.1 Окружение (фактическое)

| Инструмент | Доступность | Версия | Путь |
|---|---|---|---|
| Bun | да | 1.4.4 | `C:\Users\User02\AppData\Roaming\npm\bun.ps1` (shim) |
| Git | да | 2.56.0.windows.1 | `C:\Program Files\Git\cmd\git.exe` |
| Node.js | да | v26.13.0 | `C:\Program Files\nodejs\node.exe` |
| bunx | да | 1.4.4 | npm shim |
| npx | да | — | `C:\Program Files\nodejs\npx.ps1` |
| psql | **нет** | NOT_FOUND | не в PATH |
| pg_ctl | **нет** | NOT_FOUND | — |
| initdb | **нет** | NOT_FOUND | — |
| tsc (глобальный) | нет | — | typescript@7.0.2 локально в node_modules |
| Playwright CLI | частично | 1.65.0 | `bunx playwright test` объявлен; браузеры не установлены |

- ОС: Windows_NT (PowerShell 5.1.17763.9376).

## A3.2 Bun

- `.bun-version` = 1.4.4; фактический `bun --version` = 1.4.4; `@types/bun` = 1.4.5 (devDep), расхождения с ориентиром 1.4.4 нет. Поле `engines` в package.json не объявлено — формального требования репозитория нет, версия совпадает с историческим ориентиром. Прописывать версию как «ошибку» не требуется.

## A3.3 Зависимости

- node_modules: 41 каталог; ключевые версии совпадают с package.json (hono 4.13.18, drizzle-orm 0.45.4, pg 8.23.1, zod 4.6.7, @hono/zod-openapi 1.6.3, typescript 7.0.2, @playwright/test 1.65.0, drizzle-kit 0.31.11).
- `bun install` не выполнялся; lock-файл не изменён.

## A3.4 PostgreSQL (инвентаризация, НЕ подключение)

- Сервисы: `postgresql-1c-15` = Stopped, `postgresql-1c-18` = **Running**.
- Слушающих портов 5432/3000/5173/8080/443/3001 из текущей сессии не обнаружено (Get-NetTCPConnection пуст).
- `DATABASE_URL` не установлен; файла `.env` нет (только `.env.example`).
- psql/pg_ctl/initdb в PATH отсутствуют.
- Вывод: наличие сервиса ≠ доступ к БД. Проверка соединения/принадлежности/изоляция тестовой БД = PHASE B. В PHASE A — только инвентаризация.

## A3.5 Playwright (инвентаризация)

- `@playwright/test` 1.65.0 установлен; `e2e`-скрипты объявлены.
- Кэш браузеров: `ms-playwright` содержит только `.settings` → браузерные бинарники не установлены → исполняемый e2e = `BLOCKED_ENV` (не FAIL).

## Критерий A3

`PASS` — доступность инструментов и действующих команд установлена; для отсутствующих компонентов сформированы конкретные диагностические записи (psql/pg_ctl/initdb NOT_FOUND, браузеры не установлены, доступ к БД не доказан).