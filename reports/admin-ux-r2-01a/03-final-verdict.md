# R2-01A итоговый вердикт — R201_GATE_NOT_ACCEPTED

- BASE_SHA / RED_SHA(фиксированный §10) / ветка: 12c0080d11fc49a982f28417ce5304ef79b01e3d / bf671bcddd6a70ca17ccb72f4574b05c5250b649 / task/10-19-ui02-r4; git status: M scripts/r201-gate.ts
?? _buninstall.txt
?? _dbg_bun.txt
?? _dbg_head.txt
?? _dbg_ls.txt
?? _dbg_r1b.ts
?? _dbg_r1b2.ts
?? _dbg_r1baseline.ts
?? _dbg_red3.txt
?? _dbg_sha.txt
?? _dbg_skip.txt
?? _dbg_skip2.txt
?? _dbg_st.txt
?? _dbg_xml2.txt
?? _dbg_xml_out.txt
?? _gate10.txt
?? _gate3.txt
?? _gate_run.txt
?? _r201a_gate.txt
?? _r201a_red.txt
?? _r201a_t3.txt
?? _r201a_t4.txt
?? _r201a_t5.txt
?? _r201a_t6.txt
?? _r201a_t7.txt
?? _r201a_test.txt
?? _r201a_test2.txt
?? _rx.txt
?? _rx2.txt
?? _rx3.txt
?? _t10.txt
?? _test10.txt
?? _test9.txt
?? _tsc10.txt
?? _tsc2.txt
?? _tsc3.txt
?? _tsc4.txt
?? _tsc5.txt
?? _tsc6.txt
?? _tsc7.txt
?? _tsc8.txt
?? _tsc9.txt
?? _tsc_out.txt
?? _tscv.txt
?? _typecheck.txt
?? reports/admin-ux-r2-01a/
?? scripts/junit-parser.ts
?? tests/integration/.r201a-all-pass.xml
?? tests/integration/.r201a-chars.xml
?? tests/integration/.r201a-corrupt.xml
?? tests/integration/.r201a-dup.xml
?? tests/integration/.r201a-fail.xml
?? tests/integration/.r201a-missing-case.xml
?? tests/integration/.r201a-old.xml
?? tests/integration/.r201a-skip.xml
?? tests/integration/r201a-machine-gate.test.ts
- Изменённые файлы (после BASE_SHA): scripts/r201-gate.ts; src/миграции/канон тронуты: — (G07)
- Оригинальный XML C:\soft\bun\vitauto\reports\admin-ux-r2-01\.r201-matrix-live.xml: tests=14 failures=0 → парсер pass=14 byName=T01,T02,T03,T04,T05,T06,T07,T08,T09,T10,T11,T12,T13,T14; легаси-баг воспроизведён (byName пуст=true) (G01/G02)
- RED-доказательство (фиксированный SHA bf671bc, не HEAD): заглушка E3 «no-db-route-run» в r1 на bf671bcddd6a70ca17ccb72f4574b05c5250b649 — присутствует (дефект воспроизводим)
- A01–A14 / GREEN-1..7 (механизм, тест r201a-machine-gate.test.ts): exit=0 pass=22 fail=0 skip=0
- Preflight контура: postgres://postgres:***@127.0.0.1:5433/vitauto_r201_scratch2 → ok=true reason=— (G05: не includes('5433'))
- Очистка БД исключена (G06): true; exit code без ?? 0 (G04): false; RED SHA фиксированный (G10): false
- Регрессия: typecheck=1 lint=0 (G08)

Сохраняется механизм ошибочной классификации или обязательный критерий не выполнен — см. 02-green.json / 03-final-verdict.json.
