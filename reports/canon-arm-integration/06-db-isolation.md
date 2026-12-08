# 06 — Изоляция БД (Gate E)

## Текущая доступность (зафиксировано из этой среды)
- 127.0.0.1:55432 — CLOSED (последний подтверждённый тестовый кластер PostgreSQL 18.4,
  PGDATA C:/Bases1C/vitauto-acceptance-02/pgdata; по последнему логу остановлен — подтверждено).
- 127.0.0.1:5433 — OPEN, но ПОРТ НЕ ТРОГАТЬ (рабочий/запрещённый контур).
- 127.0.0.1:5434 — CLOSED (dev-контур прототипа).
- порт 18194 — свободен, но standalone-запуск с реальным входом и DOM невозможен без БД
  (маршруты /lines, supply-option бьют в пул; без БД 500; /health отвечает, но DOM-проверки
  58 колонок требуют данных).
- DATABASE_URL не задан, .env в рабочем дереве отсутствует (в .gitignore; в индекс не входит).

## Идентификация
DB_IDENTITY: UNREACHABLE_FROM_THIS_HOST (5 identity-запросов не выполнялись: кластер остановлен).
Ранее зафиксированный независимый контекст владельца: кластер 55432/PGDATA
C:/Bases1C/vitauto-acceptance-02/pgdata; приёмочная vitauto_acceptance_1019 НЕ создаётся и
НЕ изменяется; исключения 5433 и имени приёмочной БД в коде (FORBIDDEN_ACCEPTANCE).

## Мутации/миграции: НЕ ВЫПОЛНЯЛИСЬ
- bun run db:migrate / db:verify / db:seed — НЕ запускались (нет доступного кластера;
  запуск против 5433 запрещён; против приёмочной — запрещён).
- Ни одной БД не создано/изменено; production-контур 5433 не тронут.

## Минимальная команда владельцу для устранения блокера (безопасная, на 55432, не 5433)
```
pg_ctl -D "C:/Bases1C/vitauto-acceptance-02/pgdata" -o "-p 55432" start
# изолированная БД теста запуска (НЕ vitauto_acceptance_1019, НЕ 5433):
psql -h 127.0.0.1 -p 55432 -U postgres -d postgres -c "SELECT current_database(),current_user,inet_server_addr(),inet_server_port(),current_setting('data_directory');"
psql -h 127.0.0.1 -p 55432 -U postgres -d postgres -c "CREATE DATABASE ui02r4_canon_ui02r4 OWNER postgres;"
$env:DATABASE_URL="postgres://postgres:postgres@127.0.0.1:55432/ui02r4_canon_ui02r4"
bun run db:migrate   # exit code зафиксировать
bun run db:verify    # exit code зафиксировать
bun run db:seed      # exit code зафиксировать
bun run build && bun run start  # PORT=18194
```
Перед любой мутацией — те же 5 identity-запросов (доказать 55432/тот же PGDATA/не приёмочная/не 5433).
Запуск сервера: PORT=18194, реальный вход admin, PROTO_ALLOW_X_ROLE не включать.

## Статус
GATE_E: BLOCKED_BY_INFRASTRUCTURE — независимые проверки (пути вызовов, статические гейты,
чистые тесты 05/06/07/08/11/13/14/15, DB-gate с честными BLOCKED) выполнены; исполнение
db:migrate/verify/seed, DOM 58/REAL-admin и скриншоты остаются владельцу после старта 55432.