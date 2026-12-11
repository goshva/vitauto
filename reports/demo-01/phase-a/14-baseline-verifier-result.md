# 14 · Результат существующего baseline-verifier (STEP A5.6)

## Поиск и безопасность

- Инструмент: `tools/canon-baseline/verify-baseline.ts` — существует (R6-A era, task 10.19-R6-A).
- Реализация изучена до запуска: read-only (node:fs read/crypto hash; `execFileSync('git', …)` только чтение; selftest пишет временные фикстуры исключительно в `.tmp/verifier-fixtures` — gitignored scratch; НЕ изменяет manifest/ожидаемые SHA/канон; БД/браузер/сеть не требует).
- Классификация запуска: `READ_ONLY` (доказанно безопасен по коду + поведение прогона подтвердило: exit 0, канон не тронут — BV-15 PASS, merkle A0/A10 совпадает).

## Прогон

| Поле | Значение |
|---|---|
| Команда | `bun run tools/canon-baseline/verify-baseline.ts` (cwd = корень репозитория; artifacts по умолчанию `reports/canon-arm-ui02-r6-a`) |
| Исходный вывод | `RESULT: BV-01-manifest PASS … BV-02-artifacts PASS (23 на месте) … BV-03-tool PASS … BV-04-canon-sha256 PASS 9/9 SHA-256 совпадают с записью fingerprint … BV-05-unique-ids PASS 58 … BV-06-status-enum PASS … BV-07-coverage-sum PASS 58=58 … BV-08-snimp-ids PASS … BV-09-nv-ids PASS … BV-10-12-pass-rules PASS … BV-13-source-sha PASS (blob-identity columns.json совпадает с git HEAD blob) … BV-14-drift PASS (10 записей, UNEXPLAINED_DRIFT/SOURCE_UNAVAILABLE честно зарегистрированы) … BV-15-canon-unchanged-this-run PASS`; финальная строка `VERDICT: PASS` |
| Exit code | 0 |
| Результат | PASS (все 15 проверок BV) на существующем R6-A наборе артефактов против текущих байтов канона |
| Обнаруженные расхождения | нет расхождений канона (9/9 SHA-256 identical); дрейф-регистр R6-A содержит зарегистрированные UNEXPLAINED_DRIFT/SOURCE_UNAVAILABLE (честно маркированы, не скрыты) |

## Критерий A5.6

`PASS` — существующий verifier найден, реализация прочитана (read-only доказан), прогон выполнен (exit 0), исходный вывод/exit code/расхождения сохранены. Новая версия verifier в PHASE A не создавалась (по заданию: «если отсутствует — не создавать»; он присутствует).

## Ограничение

Verifier проверяет R6-A baseline-контур (00..15+manifest), а не новые артефакты DEMO-01-A. Его PASS не является runtime PASS приложения — это read-only сверка канона с записанным fingerprint.