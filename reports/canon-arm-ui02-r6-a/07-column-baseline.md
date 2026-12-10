# 07 — Фактический baseline покрытия колонок (R6-A Gate D)

## Метод
Статический замер из замороженного реестра (`spec/canon/columns.json`) + оверрайды фактов аудита (`src/domain/canon-columns.ts`). Классификатор **не изменён** (заморожен R5 Gate L: `tests/canon-arm/column-coverage-58.test.ts`, прогон exit 0). Отдельно от runtime: `runtimeVerification=NOT_EXECUTED` у всех колонок (нет БД/браузера — 09).

## Счёт (сумма = 58, статусы взаимоисключающие)
| Статус | Кол-во | Точные ID |
|---|---:|---|
| READ_ONLY_IMPLEMENTED | 23 | cell_select, row_number, order_date, order_internal_number, brand_fact, model_fact, aggregate_fact, gosnomer_fact, grz_fact, vin_fact, engine_fact, vehicle_plate_fact, article_fact, qty_fact, unit_fact, article, code_aa, stock_qty, reserve_qty, ordered_in_transit_qty, line_status, sum, extra_field_2 |
| FULLY_IMPLEMENTED | 10 | doc_signed_original, urgency_fact, territory_fact, qty, price, rrc, qty_norm_hours_client, extra_field_1, comment, comment_2 |
| ACTION_BASED_IMPLEMENTED | 12 | shipment_date, shipment_number, order_client_number, customer, contract, service_type, name_fact, name, unit, batch_fifo, stock_cell, supplier |
| SOURCE_NOT_IMPLEMENTED | 11 | assembly_sent_date, payment_form, paid_status, invoice_number, invoice_date, receipt_date, upd_date, upd_number, supplier_ship_territory, supplier_order_date, delivery_term |
| NOT_VERIFIED | 2 | **coefficient, extra_flag** (установлено фактическим прогоном классификатора, НЕ предположением) |

## Подтверждение исторических чисел R5
58 колонок / READ_ONLY 23 / FULLY 10 / ACTION 12 / SOURCE_NOT_IMPLEMENTED 11 / NOT_VERIFIED 2 — **совпало с историческим ориентиром R5**, но числа не были взяты из отчёта: получены повторным прогоном классификатора по актуальному реестру.

## Точный состав 11 отсутствующих источников (D3)
Состав **идентичен** историческому списку задания (assembly_sent_date…delivery_term) — изменений состава нет. Причины по колонке: MISING_DB_SOURCE (8), SEMANTIC_UNDEFINED (paid_status, upd_date, delivery_term) — см. `08-column-semantic-gaps.json`.

## D4: почему NOT_VERIFIED именно эти два
- **coefficient**: source DERIVED (не DIRECT) → правило «DIRECT+рабочий редактор ⇒ FULLY» не срабатывает; «иначе NOT_VERIFIED». Отдельный исполняемый путь «коэффициент двигает цену» существует (E2/E5/INT-ARM-12 — sale_price/маршрут), но проекция именно колонки coefficient как ячейки не исполнялась → честный NOT_VERIFIED (MISSING_PROJECTION), не фабрикуется в FULL.
- **extra_flag**: колонка ЕСТЬ (позиция 58, тип checkbox; line.extra_flag в матрице DIRECT), но viewField=null, editor unavailable, writeOp UNSUPPORTED — MISSING_VIEW/API/UI/WRITE одновременно. OV держит source='DIRECT' (факт наличия) → классификатор НЕ переводит в SOURCE_NOT_IMPLEMENTED (документированное решение реестра, не предположение). Проверено прогоном: второй NOT_VERIFIED — coefficient, а не «автоматически extra_flag».

## D5: READ_ONLY семантика (выборочно, полный реестр в 08)
- truly immutable: row_number (вычисляемая), sum/extra_field_2 (CALCULATED_ONLY), cell_select (матрица закрывает), line_status (только WORKFLOW_TRANSITION), агрегаты stock_* (движение, не редактор; транзакции/конкуренция — R6-B).
- doc_signed_original: изменяемая по назначению (снимает ТОЛЬКО доп.защиту — OD-ARM-02); полный пост-подписной перечень — владелец (CONFLICT-DOC-02).
- fact_read-only (article, brand_fact…): правка — документная операция (OD-ARM-06), не прямая.

## Gate D
PASS (baseline): 58 учтены (или расхождение доказано — расхождения нет), дублей нет, статусы взаимоисключающие (прогон exit 0), точные ID 11 SOURCE_NOT_IMPLEMENTED / 2 NOT_VERIFIED установлены фактическим прогоном, статика отделена от runtime (runtime NOT_EXECUTED). Наличие SOURCE_NOT_IMPLEMENTED/NOT_VERIFIED честно выявлено и НЕ является провалом baseline (оговорено заданием).