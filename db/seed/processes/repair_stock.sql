-- Процесс repair_stock: Ремонт со склада (без закупки)
-- Начальное состояние: статус «new», строк 1, остаток 5. запчасть есть на складе: путь идёт через резерв (M3), закупка не нужна
-- Фиксированные UUID: тест ссылается на конкретную строку, а не ищет «что-нибудь».
-- Файл сгенерирован scripts/gen-process-seeds.ts — правки вносятся в таблицу процессов.
-- Цена/срочность: sale_price=1050, cost_price=700, rrc=1239, urgency=—. Заполняет колонки, которые в UI были пустыми.

delete from line_mark where id = 'b0000000-0000-0000-0000-00000000000c';
delete from line_fact where id = 'b0000000-0000-0000-0000-00000000000c';
delete from stock_move where line_id = 'b0000000-0000-0000-0000-00000000000c';
delete from line where id = 'b0000000-0000-0000-0000-00000000000c';
delete from customer_order where id = 'a0000000-0000-0000-0000-00000000f00c';

insert into customer_order (id, number, date, operation, client_order_number,
                            counterparty_id, contract_id, organization_id, ship_date, total)
values ('a0000000-0000-0000-0000-00000000f00c', 'TEST-REPAIR_STOCK-001', '2026-11-13', 'sale', 'ЗК-REPAIR_STOCK-1',
        '66666666-6666-6666-6666-666666666601', 'ee000000-0000-0000-0000-000000000003', '55555555-5555-5555-5555-555555555501', '2026-11-20', 1050);

insert into line (id, customer_order_id, operation, status, quantity,
        nomenclature_id, customer_id, contract_id, order_date,
        internal_order_number, process_id, process_step,
        sale_price, cost_price, rrc, norm_hours, coefficient,
        urgency, territory, comment, supplier_id, service_type_id,
        warehouse_id, cell_id)
values ('b0000000-0000-0000-0000-00000000000c', 'a0000000-0000-0000-0000-00000000f00c', 'sale', 'new', 1,
        '77777777-7777-7777-7777-777777777707', '66666666-6666-6666-6666-666666666601', 'ee000000-0000-0000-0000-000000000003',
        '2026-11-13', 'ВТ-REPAIR_STOCK-1', 'repair_stock', 1, 1050, 700, 1239,
        null, 1.25,
        'обычная', 'Москва', 'запчасть есть на складе: путь идёт через резерв (M3), закупка не нужна',
        null, null,
        '44444444-4444-4444-4444-444444444401', '88888888-8888-8888-8888-888888888802')
on conflict (id) do update set status = excluded.status, quantity = excluded.quantity,
        nomenclature_id = excluded.nomenclature_id, customer_id = excluded.customer_id,
        contract_id = excluded.contract_id, order_date = excluded.order_date,
        internal_order_number = excluded.internal_order_number, process_id = excluded.process_id,
        process_step = excluded.process_step, sale_price = excluded.sale_price,
        cost_price = excluded.cost_price, rrc = excluded.rrc, norm_hours = excluded.norm_hours,
        coefficient = excluded.coefficient, urgency = excluded.urgency, territory = excluded.territory,
        comment = excluded.comment, supplier_id = excluded.supplier_id,
        service_type_id = excluded.service_type_id, warehouse_id = excluded.warehouse_id, cell_id = excluded.cell_id;
insert into line_fact (id, client_order_number, fact_name, fact_qty, fact_article, fact_unit, vehicle_plate)
values ('b0000000-0000-0000-0000-00000000000c', 'ЗК-REPAIR_STOCK-1', 'Фильтр салонный', '1', 'FLT-CAB-001', 'шт', 'А123ВС777');
insert into line_mark (id, marked, marked_by_id) values ('b0000000-0000-0000-0000-00000000000c', false, null)
on conflict (id) do update set marked = excluded.marked, marked_by_id = excluded.marked_by_id;

insert into stock_move (id, nomenclature_id, warehouse_id, cell_id, kind, quantity, line_id, comment)
values ('c0000000-0000-0000-0000-00000000000c',
        '77777777-7777-7777-7777-777777777707', '44444444-4444-4444-4444-444444444401', '88888888-8888-8888-8888-888888888802',
        'receipt', 5, 'b0000000-0000-0000-0000-00000000000c', 'Начальный остаток сида repair_stock');

-- Автомобиль: процесс начинается с открытия заказ-наряда (G1).
insert into work_order (number, date, car_id, counterparty_id, organization_id, service_type_id, total)
values ('ЗН-REPAIR_STOCK', '2026-11-13',
        'cccccccc-cccc-cccc-cccc-cccccccccc01', '66666666-6666-6666-6666-666666666601', '55555555-5555-5555-5555-555555555501', '22222222-2222-2222-2222-222222222201', 0)
on conflict do nothing;
update line set work_order_id=(select id from work_order where number='ЗН-REPAIR_STOCK' and deleted_at is null order by id limit 1)
where customer_order_id='a0000000-0000-0000-0000-00000000f00c' and work_order_id is null;
