# Снимок схемы public

Проверены одноколоночные внешние ключи внутри public и выбранные логические UUID-ссылки.
Учитываются все строки, включая логически удалённые. NULL пропускается. Числа отражают ссылки, а не уникальные записи.

Связей проверено — 110, из них с FK — 37, с данными — 78. Ссылок без цели — 0.

## Связи

| Источник | Цель | Ограничение | Заполнено | Нет цели |
|---|---|---|---:|---:|
| batch.supplier_id | counterparty.id | логическая | 62 | 0 |
| car_attribute.car_id | car.id | логическая | 13 | 0 |
| car.department_id | department.id | логическая | 4 | 0 |
| contract.counterparty_id | counterparty.id | логическая | 2 | 0 |
| contract.organization_id | organization.id | логическая | 2 | 0 |
| customer_order.author_id | app_user.id | логическая | 66 | 0 |
| customer_order.contract_id | contract.id | логическая | 142 | 0 |
| customer_order.counterparty_id | counterparty.id | логическая | 144 | 0 |
| customer_order.organization_id | organization.id | логическая | 142 | 0 |
| demo_line_examples.line_id | line.id | FK | 0 | 0 |
| employee.department_id | department.id | логическая | 5 | 0 |
| invoice_allocation.author_id | app_user.id | FK | 0 | 0 |
| invoice_allocation.cancelled_by | app_user.id | FK | 0 | 0 |
| invoice_allocation.invoice_id | invoice.id | FK | 0 | 0 |
| invoice_allocation.line_id | line.id | FK | 0 | 0 |
| invoice.author_id | app_user.id | логическая | 41 | 0 |
| invoice.counterparty_id | counterparty.id | логическая | 41 | 0 |
| invoice.customer_order_id | customer_order.id | логическая | 0 | 0 |
| invoice.organization_id | organization.id | логическая | 41 | 0 |
| invoice.supplier_order_id | supplier_order.id | логическая | 41 | 0 |
| line_fact.id | line.id | FK | 483 | 0 |
| line_mark.id | line.id | FK | 718 | 0 |
| line_order_part.line_id | line.id | FK | 0 | 0 |
| line_selection.line_id | line.id | FK | 0 | 0 |
| line_service.line_id | line.id | FK | 6 | 0 |
| line_service.service_id | service_kind.id | FK | 6 | 0 |
| line.author_id | app_user.id | FK | 639 | 0 |
| line.batch_id | batch.id | логическая | 619 | 0 |
| line.car_id | car.id | FK | 0 | 0 |
| line.cell_id | storage_cell.id | логическая | 635 | 0 |
| line.contract_id | contract.id | логическая | 710 | 0 |
| line.customer_id | counterparty.id | логическая | 718 | 0 |
| line.customer_order_id | customer_order.id | логическая | 718 | 0 |
| line.nomenclature_id | nomenclature.id | логическая | 718 | 0 |
| line.parent_line_id | line.id | FK | 235 | 0 |
| line.receipt_id | receipt.id | логическая | 253 | 0 |
| line.return_id | return_order.id | логическая | 4 | 0 |
| line.service_type_id | service_kind.id | логическая | 1 | 0 |
| line.shipment_doc_id | shipment.id | логическая | 218 | 0 |
| line.supplier_id | counterparty.id | логическая | 542 | 0 |
| line.supplier_offer_id | supplier_offer.id | FK | 0 | 0 |
| line.supplier_order_id | supplier_order.id | логическая | 528 | 0 |
| line.warehouse_id | warehouse.id | логическая | 703 | 0 |
| line.work_order_id | work_order.id | логическая | 2 | 0 |
| line.zone_id | warehouse_zone.id | логическая | 629 | 0 |
| mechanic_plan.line_id | line.id | FK | 0 | 0 |
| mechanic_plan.mechanic_id | app_user.id | FK | 0 | 0 |
| mechanic_plan.service_id | service_kind.id | FK | 0 | 0 |
| nomenclature.analog_id | nomenclature.id | FK | 1 | 0 |
| nomenclature.brand_id | brand.id | FK | 9 | 0 |
| nomenclature.unit_id | unit.id | FK | 29 | 0 |
| notice.customer_order_id | customer_order.id | логическая | 0 | 0 |
| order_reminder.assignee_id | app_user.id | FK | 0 | 0 |
| order_reminder.author_id | app_user.id | FK | 0 | 0 |
| order_reminder.cancelled_by | app_user.id | FK | 0 | 0 |
| order_reminder.done_by | app_user.id | FK | 0 | 0 |
| order_reminder.order_id | customer_order.id | FK | 0 | 0 |
| receipt.author_id | app_user.id | логическая | 39 | 0 |
| receipt.contract_id | contract.id | логическая | 39 | 0 |
| receipt.counterparty_id | counterparty.id | логическая | 91 | 0 |
| receipt.organization_id | organization.id | логическая | 39 | 0 |
| receipt.warehouse_id | warehouse.id | логическая | 91 | 0 |
| receipt.zone_id | warehouse_zone.id | логическая | 0 | 0 |
| return_item.issued_by | app_user.id | FK | 0 | 0 |
| return_item.line_id | line.id | FK | 0 | 0 |
| return_item.return_id | return_order.id | FK | 0 | 0 |
| return_item.supplier_id | counterparty.id | FK | 0 | 0 |
| return_item.supplier_order_id | supplier_order.id | FK | 0 | 0 |
| return_order.author_id | app_user.id | логическая | 0 | 0 |
| return_order.contract_id | contract.id | логическая | 0 | 0 |
| return_order.counterparty_id | counterparty.id | логическая | 4 | 0 |
| return_order.organization_id | organization.id | логическая | 0 | 0 |
| return_order.shipment_id | shipment.id | FK | 0 | 0 |
| return_order.source_return_id | return_order.id | FK | 0 | 0 |
| return_order.warehouse_id | warehouse.id | логическая | 4 | 0 |
| shipment.author_id | app_user.id | логическая | 40 | 0 |
| shipment.car_id | car.id | логическая | 15 | 0 |
| shipment.contract_id | contract.id | логическая | 40 | 0 |
| shipment.counterparty_id | counterparty.id | логическая | 56 | 0 |
| shipment.customer_order_id | customer_order.id | логическая | 55 | 0 |
| shipment.organization_id | organization.id | логическая | 40 | 0 |
| shipment.warehouse_id | warehouse.id | логическая | 56 | 0 |
| shipment.zone_id | warehouse_zone.id | логическая | 15 | 0 |
| step_evidence.line_id | line.id | FK | 790 | 0 |
| stock_move.author_id | app_user.id | логическая | 1103 | 0 |
| stock_move.batch_id | batch.id | логическая | 1083 | 0 |
| stock_move.cell_id | storage_cell.id | логическая | 1151 | 0 |
| stock_move.line_id | line.id | логическая | 1151 | 0 |
| stock_move.nomenclature_id | nomenclature.id | логическая | 1151 | 0 |
| stock_move.warehouse_id | warehouse.id | логическая | 1151 | 0 |
| stock_move.work_order_id | work_order.id | логическая | 0 | 0 |
| storage_cell.warehouse_id | warehouse.id | логическая | 12 | 0 |
| storage_cell.zone_id | warehouse_zone.id | логическая | 12 | 0 |
| supplier_offer.nomenclature_id | nomenclature.id | FK | 4 | 0 |
| supplier_offer.supplier_id | counterparty.id | FK | 4 | 0 |
| supplier_order.author_id | app_user.id | логическая | 40 | 0 |
| supplier_order.contract_id | contract.id | логическая | 40 | 0 |
| supplier_order.counterparty_id | counterparty.id | логическая | 98 | 0 |
| supplier_order.customer_order_id | customer_order.id | логическая | 98 | 0 |
| supplier_order.organization_id | organization.id | логическая | 98 | 0 |
| warehouse.organization_id | organization.id | логическая | 1 | 0 |
| work_order.author_id | app_user.id | логическая | 0 | 0 |
| work_order.car_id | car.id | логическая | 2 | 0 |
| work_order.counterparty_id | counterparty.id | логическая | 2 | 0 |
| work_order.organization_id | organization.id | логическая | 2 | 0 |
| work_order.service_type_id | service_kind.id | логическая | 2 | 0 |
| zone_task.batch_id | batch.id | логическая | 8 | 0 |
| zone_task.line_id | line.id | FK | 8 | 0 |
| zone_task.nomenclature_id | nomenclature.id | логическая | 8 | 0 |
| zone_task.warehouse_id | warehouse.id | логическая | 8 | 0 |

## UUID вне проверки

audit_log.entity_id, audit_log.trace_id, audit_log.user_id, car.model_id, contract.price_type_id, department.head_employee_id, line.deleted_by_id, line.executor_id, line.issued_by_id, line_mark.marked_by_id, line_selection.actor_id, maintenance_rule.car_model_id, nomenclature.price_type_id, step_evidence.actor_id, zone_task.done_by, zone_task.seen_by, zone_task.source_cell, zone_task.target_cell, zone_task.target_zone

## Объекты схемы

| Объект | Тип | Полей |
|---|---|---:|
| app_user | BASE TABLE | 10 |
| audit_log | BASE TABLE | 14 |
| batch | BASE TABLE | 12 |
| brand | BASE TABLE | 10 |
| car | BASE TABLE | 21 |
| car_attribute | BASE TABLE | 10 |
| contract | BASE TABLE | 15 |
| counterparty | BASE TABLE | 15 |
| customer_order | BASE TABLE | 18 |
| demo_line_examples | BASE TABLE | 2 |
| department | BASE TABLE | 9 |
| employee | BASE TABLE | 13 |
| idempotency_key | BASE TABLE | 8 |
| invoice | BASE TABLE | 21 |
| invoice_allocation | BASE TABLE | 8 |
| job | BASE TABLE | 7 |
| line | BASE TABLE | 49 |
| line_allocations | VIEW | 3 |
| line_fact | BASE TABLE | 7 |
| line_mark | BASE TABLE | 3 |
| line_order_part | BASE TABLE | 3 |
| line_order_scope | VIEW | 6 |
| line_receipt_fact | VIEW | 9 |
| line_selection | BASE TABLE | 3 |
| line_service | BASE TABLE | 2 |
| line_totals | VIEW | 5 |
| line_view | VIEW | 59 |
| maintenance_rule | BASE TABLE | 12 |
| mechanic_part | VIEW | 1 |
| mechanic_plan | BASE TABLE | 11 |
| mechanic_task | VIEW | 2 |
| nomenclature | BASE TABLE | 19 |
| notice | BASE TABLE | 8 |
| order_reminder | BASE TABLE | 11 |
| organization | BASE TABLE | 14 |
| payment_form | BASE TABLE | 8 |
| purchase_fact | VIEW | 11 |
| receipt | BASE TABLE | 16 |
| return_item | BASE TABLE | 8 |
| return_order | BASE TABLE | 18 |
| scheduled_job | BASE TABLE | 8 |
| scheduled_job_run | BASE TABLE | 8 |
| service_kind | BASE TABLE | 12 |
| shipment | BASE TABLE | 18 |
| step_evidence | BASE TABLE | 10 |
| stock_balance | VIEW | 6 |
| stock_move | BASE TABLE | 12 |
| storage_cell | BASE TABLE | 11 |
| supplier_offer | BASE TABLE | 12 |
| supplier_order | BASE TABLE | 16 |
| unit | BASE TABLE | 10 |
| warehouse | BASE TABLE | 11 |
| warehouse_zone | BASE TABLE | 11 |
| work_order | BASE TABLE | 16 |
| zone_task | BASE TABLE | 16 |
