# Состояния документов и шаги процессов

Сформировано командой bun run docs:ddd. Для проверки выполните bun run verify:ddd.
Справочник отражает таблицы переходов src/domain и карту db/process-map.json. Обработчики дополнительно проверяют права и условия операции.

## Документы

Прочерк в последнем столбце означает, что в таблице переходов нет следующего состояния.

| Документ | Код | Состояние | Допустимые переходы |
|---|---|---|---|
| Заказ поставщику | new | Черновик | confirmed, cancelled |
| Заказ поставщику | confirmed | Подтверждён | received, cancelled |
| Заказ поставщику | received | Получен | — |
| Заказ поставщику | closed | Закрыт | — |
| Заказ поставщику | cancelled | Отменён | — |
| Счёт | draft | Черновик | sent |
| Счёт | sent | Отправлен | paid |
| Счёт | paid | Оплачен | — |
| Отгрузка | new | Создана | shipped |
| Отгрузка | shipped | Отгружена | closed |
| Отгрузка | closed | Закрыта | — |
| Возврат | new | Оформлен | accepted |
| Возврат | accepted | Принят на склад | to_supplier, closed |
| Возврат | to_supplier | Передан поставщику | closed |
| Возврат | closed | Закрыт | — |
| Заказ-наряд | new | Открыт | in_work, closed |
| Заказ-наряд | in_work | В работе | closed |
| Заказ-наряд | closed | Закрыт | — |

## Процессы

Сценариев — 12, шагов — 131. Прочерк в статусе означает, что шаг не меняет статус строки.

### Основной: закупка → отгрузка (happy)

| Шаг | Узлы | Действия | Роли | Статус строки |
|---:|---|---|---|---|
| 1 | N1 | Заявка: Excel / фото | client | new |
| 2 | M1 | Автоматическая регистрация в Vitauto | manager | new |
| 3 | M2 | Поиск + подбор номенклатуры | manager | new |
| 4 | M4 | Заказ поставщику | manager | ordered |
| 5 | P1 | Обработка заказа | supplier | ordered |
| 6 | M7 | Контроль оплаты | manager | paid |
| 7 | P2 | Отгрузка → В пути | supplier | in_transit |
| 8 | K1 | Приёмка (УПД) | storekeeper | acceptance |
| 9 | K2 | Размещение по складам | storekeeper | acceptance |
| 10 | M8 | Уведомление о приходе | manager | acceptance |
| 11 | M9 | Задание на комплектацию | manager | assembly |
| 12 | K3 | Комплектация + сборочный лист | storekeeper | assembly |
| 13 | M11 | Уведомление о готовности | manager | ready_to_ship |
| 14 | M12 | Отгрузочная ведомость | manager | ready_to_ship |
| 15 | K5 | Отгрузка клиенту / ТК | storekeeper | shipped |
| 16 | N2a | Получение товара | client | shipped |
| 17 | M15, K7 | Контроль документов / Контроль документов | manager, storekeeper | closed |

### Со склада (резерв) (stock)

| Шаг | Узлы | Действия | Роли | Статус строки |
|---:|---|---|---|---|
| 1 | N1 | Заявка: Excel / фото | client | new |
| 2 | M1 | Автоматическая регистрация в Vitauto | manager | new |
| 3 | M2 | Поиск + подбор номенклатуры | manager | new |
| 4 | M3 | Резервирование на складе | manager | reserve |
| 5 | M9 | Задание на комплектацию | manager | assembly |
| 6 | K3 | Комплектация + сборочный лист | storekeeper | assembly |
| 7 | M11 | Уведомление о готовности | manager | ready_to_ship |
| 8 | M12 | Отгрузочная ведомость | manager | ready_to_ship |
| 9 | K5 | Отгрузка клиенту / ТК | storekeeper | shipped |
| 10 | N2a | Получение товара | client | shipped |
| 11 | M15, K7 | Контроль документов / Контроль документов | manager, storekeeper | closed |

### Смешанный заказ (склад + закупка) (mixed_order)

| Шаг | Узлы | Действия | Роли | Статус строки |
|---:|---|---|---|---|
| 1 | N1 | Заявка: Excel / фото | client | new |
| 2 | M1 | Автоматическая регистрация в Vitauto | manager | new |
| 3 | M2 | Поиск + подбор номенклатуры | manager | new |
| 4 | M3 | Резервирование на складе | manager | reserve |
| 5 | M4 | Заказ поставщику | manager | ordered |
| 6 | P1 | Обработка заказа | supplier | ordered |
| 7 | M7 | Контроль оплаты | manager | paid |
| 8 | P2 | Отгрузка → В пути | supplier | in_transit |
| 9 | K1 | Приёмка (УПД) | storekeeper | acceptance |
| 10 | K2 | Размещение по складам | storekeeper | acceptance |
| 11 | M8 | Уведомление о приходе | manager | acceptance |
| 12 | M9 | Задание на комплектацию | manager | assembly |
| 13 | K3 | Комплектация + сборочный лист | storekeeper | assembly |
| 14 | M11 | Уведомление о готовности | manager | ready_to_ship |
| 15 | M12 | Отгрузочная ведомость | manager | ready_to_ship |
| 16 | K5 | Отгрузка клиенту / ТК | storekeeper | shipped |
| 17 | N2a | Получение товара | client | shipped |
| 18 | M15, K7 | Контроль документов / Контроль документов | manager, storekeeper | closed |

### Самовывоз у внешнего поставщика клиентом (delivery_split)

| Шаг | Узлы | Действия | Роли | Статус строки |
|---:|---|---|---|---|
| 1 | N1 | Заявка: Excel / фото | client | new |
| 2 | M1 | Автоматическая регистрация в Vitauto | manager | new |
| 3 | M2 | Поиск + подбор номенклатуры | manager | new |
| 4 | M4 | Заказ поставщику | manager | ordered |
| 5 | P1 | Обработка заказа | supplier | ordered |
| 6 | M7 | Контроль оплаты | manager | paid |
| 7 | N4 | Самовывоз у внешнего поставщика | client | shipped |
| 8 | M17, K9 | Уведомление о самовывозе / Уведомление о самовывозе | manager, storekeeper | shipped |
| 9 | K1 | Приёмка (УПД) | storekeeper | acceptance |
| 10 | K2 | Размещение по складам | storekeeper | acceptance |
| 11 | M8 | Уведомление о приходе | manager | acceptance |
| 12 | M9 | Задание на комплектацию | manager | assembly |
| 13 | K3 | Комплектация + сборочный лист | storekeeper | assembly |
| 14 | M11 | Уведомление о готовности | manager | ready_to_ship |
| 15 | M12 | Отгрузочная ведомость | manager | ready_to_ship |
| 16 | M15, K7 | Контроль документов / Контроль документов | manager, storekeeper | closed |

### Виртуальный закуп (менеджер → админ) (virtual_buy)

| Шаг | Узлы | Действия | Роли | Статус строки |
|---:|---|---|---|---|
| 1 | N1 | Заявка: Excel / фото | client | new |
| 2 | M1 | Автоматическая регистрация в Vitauto | manager | new |
| 3 | M2 | Поиск + подбор номенклатуры | manager | new |
| 4 | M13 | Недостаточно прав, обратись к админу | manager | ordered |
| 5 | A3 | Подтверждение чека админом | admin | paid |

### Контроль комплектации → снова задание (продолжение A) (defect)

| Шаг | Узлы | Действия | Роли | Статус строки |
|---:|---|---|---|---|
| 1 | K3 | Комплектация + сборочный лист | storekeeper | assembly |
| 2 | M10 | Контроль комплектации | manager | assembly |
| 3 | M9, K8 | Задание на комплектацию / Розыск позиции | manager, storekeeper | assembly |
| 4 | K3 | Комплектация + сборочный лист | storekeeper | assembly |
| 5 | M11 | Уведомление о готовности | manager | ready_to_ship |
| 6 | M12 | Отгрузочная ведомость | manager | ready_to_ship |
| 7 | K5 | Отгрузка клиенту / ТК | storekeeper | shipped |
| 8 | N2a | Получение товара | client | shipped |
| 9 | M15, K7 | Контроль документов / Контроль документов | manager, storekeeper | closed |

### Отмена заказа у поставщика (cancel_supplier)

| Шаг | Узлы | Действия | Роли | Статус строки |
|---:|---|---|---|---|
| 1 | N1 | Заявка: Excel / фото | client | new |
| 2 | M1 | Автоматическая регистрация в Vitauto | manager | new |
| 3 | M2 | Поиск + подбор номенклатуры | manager | new |
| 4 | M4 | Заказ поставщику | manager | ordered |
| 5 | P1 | Обработка заказа | supplier | ordered |
| 6 | M7 | Контроль оплаты | manager | paid |
| 7 | M15 | Контроль документов | manager | return |
| 8 | M16 | Заявка на возврат поставщику | manager | return |
| 9 | P3 | Приём возврата | supplier | return |

### Возврат от клиента (return)

| Шаг | Узлы | Действия | Роли | Статус строки |
|---:|---|---|---|---|
| 1 | N3 | Возврат товара | client | return |
| 2 | K6 | Приёмка / подготовка возврата | storekeeper | return |
| 3 | M19 | Отгрузочная ведомость (корректировка) | manager | return |
| 4 | M16 | Заявка на возврат поставщику | manager | return |
| 5 | K6 | Приёмка / подготовка возврата | storekeeper | return |
| 6 | P3 | Приём возврата | supplier | return |

### Возврат поставщику (от менеджера) (return_mgr)

| Шаг | Узлы | Действия | Роли | Статус строки |
|---:|---|---|---|---|
| 1 | M16 | Заявка на возврат поставщику | manager | return |
| 2 | K6 | Приёмка / подготовка возврата | storekeeper | return |
| 3 | P3 | Приём возврата | supplier | return |
| 4 | M15, K7 | Контроль документов / Контроль документов | manager, storekeeper | closed |

### Отказ клиента при получении товара (return_internal)

| Шаг | Узлы | Действия | Роли | Статус строки |
|---:|---|---|---|---|
| 1 | N2a | Получение товара | client | shipped |
| 2 | N3 | Возврат товара | client | return |
| 3 | K6 | Приёмка / подготовка возврата | storekeeper | return |
| 4 | M10 | Контроль комплектации | manager | assembly |
| 5 | M9 | Задание на комплектацию | manager | assembly |
| 6 | K3 | Комплектация + сборочный лист | storekeeper | assembly |
| 7 | M11 | Уведомление о готовности | manager | ready_to_ship |
| 8 | M12 | Отгрузочная ведомость | manager | ready_to_ship |
| 9 | M15, K7 | Контроль документов / Контроль документов | manager, storekeeper | closed |

### Поступление машины в ремонт (car_repair_in)

| Шаг | Узлы | Действия | Роли | Статус строки |
|---:|---|---|---|---|
| 1 | N1 | Заявка: Excel / фото | client | new |
| 2 | G1 | Открытие заказ-наряда | chief_mechanic | new |
| 3 | M2 | Поиск + подбор номенклатуры | manager | new |
| 4 | M3 | Резервирование на складе | manager | reserve |
| 5 | M4 | Заказ поставщику | manager | ordered |
| 6 | P1 | Обработка заказа | supplier | ordered |
| 7 | M7 | Контроль оплаты | manager | paid |
| 8 | P2 | Отгрузка → В пути | supplier | in_transit |
| 9 | K1 | Приёмка (УПД) | storekeeper | acceptance |
| 10 | K2 | Размещение по складам | storekeeper | acceptance |
| 11 | M8 | Уведомление о приходе | manager | acceptance |
| 12 | M9 | Задание на комплектацию | manager | assembly |
| 13 | K3 | Комплектация + сборочный лист | storekeeper | assembly |
| 14 | M11 | Уведомление о готовности | manager | ready_to_ship |
| 15 | G3 | Выдача в ремонтную зону | chief_mechanic | assembly |
| 16 | G4, G5 | Нормо-часы / Зарплатный фонд | chief_mechanic | — |
| 17 | G9 | Печать комплекта документов и выдача авто | chief_mechanic | closed |

### Ремонт со склада (без закупки) (repair_stock)

| Шаг | Узлы | Действия | Роли | Статус строки |
|---:|---|---|---|---|
| 1 | N1 | Заявка: Excel / фото | client | new |
| 2 | G1 | Открытие заказ-наряда | chief_mechanic | new |
| 3 | M2 | Поиск + подбор номенклатуры | manager | new |
| 4 | M3 | Резервирование на складе | manager | reserve |
| 5 | M9 | Задание на комплектацию | manager | assembly |
| 6 | K3 | Комплектация + сборочный лист | storekeeper | assembly |
| 7 | M11 | Уведомление о готовности | manager | ready_to_ship |
| 8 | G3 | Выдача в ремонтную зону | chief_mechanic | assembly |
| 9 | G4, G5 | Нормо-часы / Зарплатный фонд | chief_mechanic | — |
| 10 | G9 | Печать комплекта документов и выдача авто | chief_mechanic | closed |
