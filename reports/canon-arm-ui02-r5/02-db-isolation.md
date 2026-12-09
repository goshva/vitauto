# 02 — Gate B: изоляция PostgreSQL

Фактическая доступность из среды: 127.0.0.1:55432 OPEN (TCP), 5433 OPEN (запрещён — не трогали), 5434 CLOSED, 18194 CLOSED (свободен).
Аутентификация: SCRAM — попытка postgres без пароля отклонена (SASL SCRAM-SERVER-FIRST-MESSAGE: client password must be a string). DATABASE_URL не задан, .env отсутствует; PGPASSWORD не задан; jobs-backup более НЕ подставляет 'postgres' по умолчанию (фикс: env наследуется только явно).
Владелец обеспечивает запуск — старт кластера есть; креденшелы владельцем не выдавались и НЕ запрашивались в открытом чате (запрещено заданием). Fail-fast для backup: exit 2 с диагнозом, мёртвый фолбэк-прототип 5434 в dbUrl удалён (см. 10).
Идентификация 5 запросами: НЕ ВЫПОЛНЕНА (нет аутентифицированного подключения в этой среде; ни одной мутации БД не выполнялось: db:migrate/db:verify/db:seed НЕ запускались; 5433 не трогали; vitauto_acceptance_1019 не изменяли; новых БД не создавали).
Имя БД как единственное доказательство принадлежности — не используется (изоляция доказывается 5 запросами; у владельца: кластер 55432/PGDATA C:/Bases1C/vitauto-acceptance-02/pgdata).
Фолбэки приложения/тестов: src/db.ts fallback `127.0.0.1:5434/vitauto_proto` (down), тесты — тот же путь; новый fail-fast backup-env (путь pg_dump более не 5434); выше нет секрета.
Разделение baseline/final/mutation/backup-restore: baseline=da1da979+65967d0 (только чтение git), final=0738ff8, mutation=не выполнялось (нет креда), backup=owner-команда.
Минимальная команда владельцу (без пароля в чате; единственная переменная окружения процесса; пароль владелец подставляет локально, не в файл/чат):
  $env:DATABASE_URL="<см. ниже, подставляется владельцем локально — в чат не выводится>"
  bun run db:migrate   # exit зафиксировать
  bun run db:verify    # exit зафиксировать (повтор: 37 журнала при отсутствии новых миграций)
  bun run db:seed      # exit зафиксировать
  bun run build && DATABASE_URL=$env:DATABASE_URL bun run src/server.ts (PORT=18194, PROTO_ALLOW_X_ROLE не включать, реальный admin-вход)
Доказательство изоляции ПЕРЕД мутацией (команда владельцу, где <isolated> — уникальное имя контура прогона, НЕ vitauto_acceptance_1019, НЕ 5433):
  psql … -c "SELECT current_database(), current_user, inet_server_addr(), inet_server_port(), current_setting('data_directory');"  # 5 значений совпадают с 55432/PGDATA приёмки
Gate B: BLOCKED_BY_OWNER_CREDENTIAL (старт кластера обеспечен владельцем; кред недоступен этой среде; ни одной мутации не выполнялось — нарушений запрета нет).