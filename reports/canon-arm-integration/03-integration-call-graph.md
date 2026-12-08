# 03 — Интеграционный граф вызовов (проверен кодом после применения, не по импортам)

## Путь чтения — экран /lines (HTML, HTMX)
```
GET /lines  (accept: text/html | HX-Request)
  → src/server.ts:76 app.get('/lines') → lines-ui.linesPanel(operation, filters, roleOf(c))
    → lines-ui.ts:98 canonTableHtml(rows, { view: operation==='purchase' ? 'purchases' : 'sales',
                                          role, statuses: [...STATUSES], signedOriginal: false })
      → views/canon-lines.ts:25 canonTableHtml — канонический HTML-рендерер
        → domain/canon-columns.ts CANON_COLUMNS (58, единственный источник spec/canon/columns.json)
        → domain/canon-projection.ts projectCanonLine(row, role) → CellState (VALUE/NULL_VALUE/
          ZERO_VALUE/RESTRICTED_VALUE/SOURCE_NOT_IMPLEMENTED/...)
        → domain/cell-policy.ts effectiveCell(...) — матрица 870/1740, OD-ARM-02/04/07:
          «sum,extra_field_2,stock_qty,reserve_qty,ordered_in_transit_qty» для storekeeper/mechanic
          НЕ VISIBLE_EDITABLE; price → VISIBLE_RESTRICTED; подписание (signedOriginal) НЕ открывает.
    загрузка строк: lines-ui.ts:78 canonLoadRows(operation, filters) (lines-query.ts:48)
      → LIST_SQL (один пакетный запрос, view sales|purchases, без N+1 — E.4)
```

## Путь чтения — API /lines (JSON)
```
GET /lines (accept: application/json)
  → src/lines.ts listRoute
    → role = roleOf(c); strippedRows = rows.rows.map(r => stripRestrictedRow(r, role))
      → domain/canon-projection.ts stripRestrictedRow — серверная санитизация:
        storekeeper/mechanic: cost_price/cost_sum/nomenclature/sale_price (admin/manager — поля видны)
    → hideColumns(role, strippedRows) (domain/columns) — закрытые колонки убраны ПЕРЕД отдачей (ФТ v2 п.5)
```

## Путь записи — PATCH /lines/:id/fields/:field
```
PATCH /lines/:id/fields/:field
  → lines-fields.ts fields.openapi(patchRoute)
    1. EDITABLE[field] — только разрешённые поля ручной правки
    2. deniedColumn(roleOf(c), field) — ФТ v2 п.5 (кладовщик/механик не правят себестоимость)
    3. loadLine(id): status closed|shipped|return → 409 line_closed (OD-ARM-02; подписание не открывает)
    4. DIRECT_FORBIDDEN_FIELDS.has(field) → 400 field_protected (canon-auth; OD-ARM-04/07, I.5:
       sum/extra_field_2/stock_qty/reserve_qty/ordered_in_transit_qty/line_status/assembly_sent_date/
       payment_form/paid_status/invoice_number/invoice_date/receipt_date/upd_date/upd_number/
       supplier_ship_territory/supplier_order_date/delivery_term/extra_flag)
    5. If-Match version guard
    6. coefficient: sale_price = round(rrc * $2, 2) (OD-ARM-03; НЕ cost_price*coefficient)
    7. transaction/audit: recordField до/после (audit-line.ts) — остальной путь сбрасывает коэффициент
```

## Путь записи — supply-option (оба endpoint'а)
```
GET  /lines/:id/supply-options  → supply-options.ts: optionsFor(nomenclatureId, chosenId, roleOf(c))
  → const stripPrice = !costVisible(role); map price: stripPrice ? null : x.price
POST /lines/:id/supply-option   → roleOf(c) guard('purchase.create')
  → второй branch: const stripPrice2 = !costVisible(roleOf(c)); price: stripPrice2 ? null : o.price
  → domain/od-arm-contract.ts:19 costVisible = !COST_HIDDEN_ROLES.includes(role) (storekeeper, mechanic)
```

## Финансовые данные (оба представления)
```
Database → role-aware projection (canon-projection / canon-columns cost-правила)
  → server-side sanitization (stripRestrictedRow в lines.ts для JSON; costVisible в supply-options)
  → HTML (canonTableHtml role) / JSON (stripRestrictedRow) / HTMX (тот же HTML-путь, HX-Request)
```

## Доказуемость (не импорт)
- canonTableHtml вызывается в linesPanel (линия 98) — единственный HTML-рендер списка строк.
- canonLoadRows вызывается в linesPanel (строка 78) — загрузка через маршрут, не мёртвый импорт.
- stripRestrictedRow вызывается в lines.ts listRoute (реальный JSON-путь).
- optionsFor/second-branch — costVisible(roleOf(c)) в обоих ответах.
- Пять unit-проверок SV-* (registry-finance-policy-projection) + 22 теста Gate D (8 чистых PASS,
  7 маршрутных BLOCKED из-за остановленного кластера 55432) исполняют именно эти цепочки.