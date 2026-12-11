# 18 · Дельта покрытия колонок относительно предыдущего аудита (DEMO-01-A, STEP A7.4)

## Метод (важно)

- Исторический классификатор R6-A `reports/canon-arm-ui02-r6-a/07-column-baseline.json` (23/10/12/11/2 = 58) — **HISTORICAL_ONLY**: результат прогона классификатора той эпохи, НЕ текущий runtime-результат.
- Текущая оценка — статическое substring-сканирование присутствия id в schema/projection/domain/routes/views (17-column-static-baseline.csv/json). Это **другой метод** (присутствие поля vs редактор/маршрут/семантика), поэтому дельта по 11 SOURCE_NOT_IMPLEMENTED-колонкам классифицирована `COMPARISON_NOT_POSSIBLE`, а не IMPROVED.
- Различие «изменение реализации» vs «изменение метода измерения» удержано: 0 IMPROVED/REGRESSED объявлено; 2 `NEWLY_VERIFIED_STATICALLY` — только смена метода (coefficient, extra_flag: исторически NOT_VERIFIED → статическое присутствие найдено; runtime НЕ проверен).

## Сводка дельта-статусов

| Дельта-статус | Колонок | Состав |
|---|---:|---|
| UNCHANGED | 45 | историческое покрытие R6-A подтверждено статическим присутствием; семантика/редактор/маршрут не перепроверялись (метод статический) |
| NEWLY_VERIFIED_STATICALLY | 2 | coefficient, extra_flag (историч. NOT_VERIFIED → статическое присутствие; runtime не проверялся) |
| COMPARISON_NOT_POSSIBLE | 11 | assembly_sent_date, payment_form, paid_status, invoice_number, invoice_date, receipt_date, upd_date, upd_number, supplier_ship_territory, supplier_order_date, delivery_term (историч. SOURCE_NOT_IMPLEMENTED: у классификатора критерий «нет редактора/маршрута»; статика находит substring-хиты schema/projection — семантика не сверялась) |
| IMPROVED | 0 | НЕ объявлялось функциональное улучшение по изменению классификатора |
| REGRESSED | 0 | не обнаружено на уровне статического присутствия |

## Перепроверка исторически проблемных полей (A7.3)

| Поле | Источник статически | Проекция статически | Маршрут | Редактор | Семантика согласована | Прямое редактирование | Изменение с прошлого аудита |
|---|---|---|---|---|---|---|---|
| assembly_sent_date | да (1 хит schema, 3 projection) | да | не проверялось | не проверялось | не проверялось | требуется ли — не установлено | COMPARISON_NOT_POSSIBLE |
| payment_form | да | да | нет hits | нет | не проверялось | исторически меняется операцией | COMPARISON_NOT_POSSIBLE |
| paid_status | да | да | нет | нет | не проверялось | операцией | COMPARISON_NOT_POSSIBLE |
| invoice_number/invoice_date | да | да | нет | нет | не проверялось | операцией | COMPARISON_NOT_POSSIBLE |
| receipt_date | да | да | нет | нет | не проверялось | операцией | COMPARISON_NOT_POSSIBLE |
| upd_date/upd_number | да | да | нет | нет | не проверялось | операцией | COMPARISON_NOT_POSSIBLE |
| supplier_ship_territory | да | да | нет | нет | не проверялось | операцией | COMPARISON_NOT_POSSIBLE |
| supplier_order_date | да | да | нет | нет | не проверялось | операцией | COMPARISON_NOT_POSSIBLE |
| delivery_term | да | да | 6 hits routes | нет | не проверялось | операцией | COMPARISON_NOT_POSSIBLE |
| coefficient | 0 schema / 18 projection / 1 domain / 1 routes / 9 views | да | да (слабо) | не проверялось | не проверялось | исторически расчётный | NEWLY_VERIFIED_STATICALLY (метод) |
| extra_flag | да | да | нет | нет | не проверялось | исторически «полноценная колонка реестра (позиция 58)» per source-manifest extra_flag | NEWLY_VERIFIED_STATICALLY (метод) |

Отсутствие редактора НЕ классифицировано как дефект: для payment_form/coefficient/upd_* и т.п. значение меняется бизнес-операцией (расчёт/печать/приход), а не прямым редактированием — этот вопрос относится к функциональной диагностике (PHASE C), не к baseline.

## Критерий A7

`PASS` — все 58 канонических колонок учтены без дублей (BV-05: 58/58); статическое покрытие отделено от runtime (явная колонка «runtime не проверялось» во всех строках); историческая таблица не выдана за текущий результат; дельта классифицирована с разделением «изменение метода» vs «изменение реализации».