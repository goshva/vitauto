# R1 Этап A — аудит коммита 00bde7c (базовый)

## A1. Фиксация исходного состояния
- HEAD = `00bde7c48d6a65747712fdb5aa499651c3d5e059` (ветка `task/10-19-ui02-r4`), родитель `a6be881`.
- Рабочее дерево до правок: только регенерированные сиды + новая миграция + src-изменения (правки внесены генерированными файлами, не ручным SQL).
- Полный diff сида (процессы/узлы) сохранён: `reports/admin-ux-00-01-r1/_raw_commit_diff.txt`.

## A2. 15 файлов коммита — назначение, источник, влияние
| Файл | Назначение | Источник значения | Влияние | Тест |
|---|---|---|---|---|
| scripts/gen-process-seeds.ts | генератор 12 процессных сидов | таблица PROCESSES (смысл процесса) | начальное состояние, финансы, поставщик, вид услуги | unit/r1-seeds-contract, r1-determinism |
| scripts/gen-nodes-seed.ts | сид ручной проверки узлов (ПРОВ-) | db/process-map.json | визуальный набор, total заказов | тот же |
| db/seed/processes/*.sql (12) | артефакты генератора | генератор | то же | тот же + детерминизм |
| db/seed/nodes.sql | артефакт генератора узлов | генератор | total=0 → согласован | тот же |

Ключевые выводы аудита исходного коммита (до правок, чтение diff):
1. **B3 подтверждён**: `const supplier = p.supplierId ?? (PURCHASE.has(p.id) ? SUPPLIER : null)` — поставщик назначался ПРОЦЕССУ целиком; mixed_order получал поставщика на ОБЕ строки. Починено на уровне строки (stockQty===0).
2. **B4 подтверждён**: `serviceKindId ?? (p.car ? SERVICE_KIND : null)` — repair_stock (запчасть, car:true) получал вид услуги 2222... только по автомобилю. Убрано: только явный service_kind_id.
3. **C1**: формула total `sale0*(i+1)` согласована с sale_price строки и quantity (i+1); у узлов customer_order total=0 при sale_price 1200/qty 1 — исправлено в генераторе узлов (1200×узлов шага), изоляция набора (префикс ПРОВ-, отдельный ключ --nodes, удаление только по префиксу) задокументирована как доказанная.
4. **D3**: удаление по id/префиксу ПРОВ- перед вставкой → безопасно; on-conflict на line_fact/line_mark расширен финансовыми колонками (сходится при повторе без удаления).
5. **E1**: canon-lines.ts рендерил cell_select как текст true/false — восстановлен checkbox.
6. **E2**: line_mark.marked_by_id никогда не заполнялся; loadMarked — глобальный (P04 предыдущего задания). Добавлен line_selection (актовая изоляция) + marked_by_id для совместимости.
7. **E4**: app.request в /ui/lines/step и /ui/lines/transition игнорировал ответ — проверяется; прочие маршруты (offer/job/supply/import/documents/returns/unidentified/purchase) уже проверяли res.ok.
8. **E5**: handlers передавали `{}` вместо отбора — фильтры из тела формы переносятся (hx-include #lines-filter).
9. **E6**: effectiveCell получал actorId:'admin'/status:''/authorId:null — теперь факт строки (status, signedOriginal строки, lineClosed по статусу closed) + actorId запроса.
10. **E7**: обёртка `<div id="actions">` дублировала id панели — убрана (класс + data-testid); остальные фрагменты id="actions" (job/supply/import/zone/cell) тоже.

Фабрикаций нет: каждый пункт — чтение кода HEAD + сгенерированный SQL + статический тест. Живые прогоны (браузер, БД) — BLOCKED_ENV, не засчитаны PASS.
