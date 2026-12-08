# 01 — Корневая причина (P0_CANONICAL_ARM_INTEGRATION_MISSING)

## Дефект (проверен владельцем)
`git diff --name-status 65967d0 HEAD -- src/` до восстановления показывал ТОЛЬКО добавления
7 новых канонических модулей (canon-auth, canon-columns, canon-projection, cell-policy,
decimal, od-arm-contract, views/canon-lines) и НОЛЬ изменений пяти существующих исходников,
через которые проходит исполнение:
`src/lines.ts`, `src/lines-ui.ts`, `src/lines-query.ts`, `src/lines-fields.ts`,
`src/supply-options.ts`. git grep не находил подключения канонического рендерера к
действующим маршрутам. Следовательно, успешные unit-тесты новых модулей не доказывали
интеграцию: модули существовали, но НИ ОДИН маршрут их не звал.

Классификация: P0_CANONICAL_ARM_INTEGRATION_MISSING.

## Что сделано (5 исходников, источник №1 patch SHA 27AEC89B…, применён точно)
1. `src/lines-ui.ts` — панель `/lines` теперь рендерит HTML через `canonTableHtml`
   (views/canon-lines) с `view: 'sales'|'purchases'`, `role`, `statuses: [...STATUSES]`;
   загрузка строк переведена на `canonLoadRows` (lines-query) — новый канонический загрузчик
   реально достижим из маршрута (был мёртвый импорт). Удалён дублирующий импорт canon-lines
   и неиспользуемый linesTable. Подписан лимит строк ≤200 (было 201 — нарушение arch rule,
   внесено патчем; исправлено).
2. `src/lines.ts` — GET /lines (JSON) применяет `stripRestrictedRow(row, roleOf(c))`
   (canon-projection) ДО hideColumns: серверная санитизация финансовых колонок по роли на
   JSON-пути. Убран неиспользуемый CanonCell; блок проекции перемещён ПОСЛЕ объявления
   `rows` (patch вставил его до объявления → TS2448/2454). Исправлена arity.
   Цепочка: route lines → canon projection (JSON), route lines-ui → canon-lines (HTML).
3. `src/lines-query.ts` — добавлен `canonLoadRows(operation, filters, 100)`: каноническая
   загрузка полной строки view (58 колонок проекции, один пакетный запрос LIST_SQL,
   без N+1); заменён BOM-символ (U+FEFF), внесённый патчем в начало файла.
4. `src/lines-fields.ts` — PATCH /lines/:id/fields/:field: guard «закрытые строки и
   зарегистрированные документы неизменяемы» (статусы closed|shipped|return, OD-ARM-02,
   подписание не открывает); guard DIRECT_FORBIDDEN_FIELDS из canon-auth (вычисляемые/
   складские/этапные поля, OD-ARM-04/07 I.5); UPDATE sale_price = round(rrc * coefficient,2)
   вместо round(cost_price * coefficient) — OD-ARM-03 (цена продажи=РРЦ×коэффициент, НЕ
   себестоимость). Исправлена arity problemResponse (2 аргумента, patch давал 3 → TS2554);
   добавлен импорт DIRECT_FORBIDDEN_FIELDS. Укорочен комментарий → ≤200 строк (было 206).
5. `src/supply-options.ts` — ОБА supply endpoints (optionsFor GET-список и POST
   /lines/:id/supply-option) закрывают price=null для ролей, где costVisible=false
   (storekeeper/mechanic; admin видит). optionsFor получил role-параметр (patch ссылался
   на несуществующий c); убран дублирующийся ключ price (TS1117); stripPrice2 теперь
   используется в return (TS6133 убран), без `: any`.

## Дополнительные исправления первопричин (не «слепое применение», B.3)
- BOM удалён из `src/lines-query.ts:1` (патч внёс U+FEFF).
- Дублирующий импорт `canonTableHtml` удалён (TS2300).
- Мёртвый импорт `canonLoadRows` превращён в реальный вызов через маршрут (D-реестр
  «нельзя считать импорт достаточным доказательством вызова»).
- `STATUSES` импортирован в lines-ui (TS2552, patch ссылался на несуществующий STATUSES.map(id)).

## Проверка источника №2 (рабочая копия C:\Bases1C\vitauto-standalone, только чтение)
- git diff рабочей копии по 5 файлам (142 строки hunk) vs патч (142 строки): 0 расхождений
  после нормализации index-строк — патч точно воспроизводит восстановленную копию.
- В рабочей копии 7 канонических модулей неотслеживаемые (присутствуют), 5 исходников
  изменены; иных src-изменений в дереве копии нет (мусорные echo/else/fi/iniClaster.sh вне
  src — не переносились).
- Старый патч НЕ считался полной реализацией: после применения найдены и исправлены
  первопричины (BOM, дублирующий импорт, мёртвый загрузчик, arity, STATUSES, 200-строк).

Не копировались 7 модулей повторно (уже в HEAD da1da979). Не создан recovery-пакет.
История не переписывалась; коммит ниже (Gate H) — обычный новый коммит в task/10-19-ui02-r4.