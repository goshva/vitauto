-- Процесс virtual_buy: Виртуальный закуп (менеджер → админ)
-- Начальное состояние: статус «new», строк 1, остаток 0. короткий процесс: заявка сразу уходит в закупку без комплектации
-- Фиксированные UUID: тест ссылается на конкретную строку, а не ищет «что-нибудь».
-- Файл сгенерирован scripts/gen-process-seeds.ts — правки вносятся в таблицу процессов.
-- Цена/срочность: sale_price=1200, cost_price=850, rrc=1416, urgency=—. Заполняет колонки, которые в UI были пустыми.

delete from line_mark where id = 'b0000000-0000-0000-0000-000000000005';
delete from line_fact where id = 'b0000000-0000-0000-0000-000000000005';
delete from stock_move where line_id = 'b0000000-0000-0000-0000-000000000005';
delete from line where id = 'b0000000-0000-0000-0000-000000000005';
delete from customer_order where id = 'a0000000-0000-0000-0000-00000000f005';

insert into customer_order (id, number, date, operation, client_order_number,
                            counterparty_id, contract_id, organization_id, ship_date, total)
values ('a0000000-0000-0000-0000-00000000f005', 'TEST-VIRTUAL_BUY-001', '2026-11-13', 'sale', 'ЗК-VIRTUAL_BUY-1',
        '66666666-6666-6666-6666-666666666601', 'ee000000-0000-0000-0000-000000000003', '55555555-5555-5555-5555-555555555501', '2026-11-20', 1200);

insert into line (id, customer_order_id, operation, status, quantity,
        nomenclature_id, customer_id, contract_id, order_date,
        internal_order_number, process_id, process_step,
        sale_price, cost_price, rrc, norm_hours, coefficient,
        urgency, territory, comment, supplier_id, service_type_id)
values ('b0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-00000000f005', 'sale', 'new', 1,
        '77777777-7777-7777-7777-777777777705', '66666666-6666-6666-6666-666666666601', 'ee000000-0000-0000-0000-000000000003',
        '2026-11-13', 'ВТ-VIRTUAL_BUY-1', 'virtual_buy', 1, 1200, 850, 1416,
        null, 1.25,
        'обычная', 'Москва', 'короткий процесс: заявка сразу уходит в закупку без комплектации',
        '66666666-6666-6666-6666-666666666604', null)
on conflict (id) do update set status = excluded.status, quantity = excluded.quantity,
        nomenclature_id = excluded.nomenclature_id, customer_id = excluded.customer_id,
        contract_id = excluded.contract_id, order_date = excluded.order_date,
        internal_order_number = excluded.internal_order_number, process_id = excluded.process_id,
        process_step = excluded.process_step, sale_price = excluded.sale_price,
        cost_price = excluded.cost_price, rrc = excluded.rrc, norm_hours = excluded.norm_hours,
        coefficient = excluded.coefficient, urgency = excluded.urgency, territory = excluded.territory,
        comment = excluded.comment, supplier_id = excluded.supplier_id,
        service_type_id = excluded.service_type_id;
insert into line_fact (id, client_order_number, fact_name, fact_qty, fact_article, fact_unit, vehicle_plate)
values ('b0000000-0000-0000-0000-000000000005', 'ЗК-VIRTUAL_BUY-1', 'Свеча зажигания', '1', 'SPK-IR-001', 'шт', 'А123ВС777');
insert into line_mark (id, marked, marked_by_id) values ('b0000000-0000-0000-0000-000000000005', false, null)
on conflict (id) do update set marked = excluded.marked, marked_by_id = excluded.marked_by_id;
