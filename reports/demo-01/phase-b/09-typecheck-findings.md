# 09 · Typecheck findings (B5.1) — перепроверка, ошибки НЕ исправлялись (§9)

Команда: `bun run typecheck` (`tsc --noEmit`; без записи, побочек нет). Полный лог: `evidence/b5-typecheck.log` (utf8, не последние 300 символов). Exit code 1 (исторически FAIL на этой же базовой линии — RECHECK_REQUIRED PHASE A → теперь фактическое состояние зафиксировано).

## Фактический набор (5 ошибок, 3 файла)

| # | Файл | Строка:символ | Код | Сообщение | Первопричина |
|---|---|---|---|---|---|
| 1 | src/lines-ui-handlers.ts | 12:43 | TS6133 | 'toggleSelection' is declared but its value is never read | импорт `toggleSelection` из ./selection.ts не используется в модуле (экспорт-заглушка импорта) |
| 2 | src/lines-ui-handlers.ts | 64:26 | TS2367 | This comparison appears to be unintentional … 'string \| File \| undefined' and 'boolean' have no overlap | `form.selected` (string\|File\|undefined) сравнивается с boolean литералами |
| 3 | src/lines-ui-handlers.ts | 64:66 | TS2367 | та же пара типов, второй литерал | тот же `wantSelected === null`-блок: тип формы не сужен до `string \| undefined` |
| 4 | src/views/lines.ts | 93:22 | TS2339 | Property 'actorMarked' does not exist on type 'Row' | R2-04A добавила колонку `actorMarked` в SQL (lines-query.ts \$ACTOR), тип `Row` в views/lines.ts не расширен (известная историческая ошибка actorMarked) |
| 5 | src/views/lines.ts | 101:55 | TS2339 | Property 'actorMarked' does not exist on type 'Row' | использование `r.actorMarked` в чекбоксе отметки (тот же дрейф типа) |

Количества: 5 всего; строки 93/101 = 2 «исторические» actorMarked (перепроверены — подтверждены как НЕ исправленные, §9); +3 новые в lines-ui-handlers.ts (артефакт того же R2-контура: обработчики toggle появлялись позже типа Row).

Влияние на запуск: **нулевое для runtime** — `tsc --noEmit` не исполняет код; Bun компилирует JIT и не применяет tsc-ошибки; реальный сервер запущен (12-runtime-smoke.json: health 200, db up; /login 200; авторизация 3 ролей работает; механизм toggle исполняется 200). Ошибка блока «нельзя объявить PASS по typecheck» не применяется: PASS runtime получен фактическим исполнением, typecheck остаётся самостоятельным FAIL.

Классификация: APP_DEFECT, P2 (не блокирует PHASE C/инфраструктурную диагностику; категория «не исправлено в PHASE B» по §9 — отдельное инженерное задание при желании владельца).
Не исправлялись: src не изменён (git diff пусто), строки не трогались.