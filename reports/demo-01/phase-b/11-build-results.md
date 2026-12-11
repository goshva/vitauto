# 11 · Результаты сборки (B5.3)

Сборка выполнялась только в отдельный выходной каталог (запрет §4.1/§B5.3: «не перезаписывать существующий dist без необходимости»).

- Команда (фактическая, без правки package.json): `bun build src/server.ts --target node --outdir <temp>`:
  `C:\Users\User02\AppData\Roaming\npm\node_modules\bun\bin\bun.exe build src/server.ts --target node --outdir C:\Users\User02\AppData\Local\Temp\2\dsh-60ZRHl\vitauto-demo01b\b5-build-out`
- Результат: **exit 0**. Выход: `server.js` — 1 551 884 байта (один файл, в отдельном temp-каталоге).
- `dist/` не тронут: каталог `dist\` в репозитории не создавался и не перезаписывался (git status: только `?? reports/demo-01/phase-b/`).
- Полный лог: `reports/demo-01/phase-b/evidence/b5-build.log`.
- Ограничение: это статическая сборка entrypoint (Bun → node target). Не путать с «приложение готово»: запуск проверен отдельно исполнением `bun.exe run src/server.ts` (12-runtime-smoke.json), не сборкой.

Вердикт блока: PASS (сборка выполнима в отдельный каталог; dist не задет; команда зафиксирована дословно).