-- Процесс return: Возврат от клиента
-- Начальное состояние: статус «shipped», строк 1, остаток 0. вернуть можно только отгруженное (N3): строка shipped + реальная отгрузка (expense) + shipment_doc_id
-- Фиксированные UUID: тест ссылается на конкретную строку, а не ищет «что-нибудь».
-- Файл сгенерирован scripts/gen-process-seeds.ts — правки вносятся в таблицу процессов.
-- Цена/срочность: sale_price=500, cost_price=340, rrc=590, urgency=—. Заполняет колонки, которые в UI были пустыми.

delete from line_mark where id = 'b0000000-0000-0000-0000-000000000008';
delete from line_fact where id = 'b0000000-0000-0000-0000-000000000008';
delete from stock_move where line_id = 'b0000000-0000-0000-0000-000000000008';
delete from line where id = 'b0000000-0000-0000-0000-000000000008';
delete from customer_order where id = 'a0000000-0000-0000-0000-00000000f008';

insert into customer_order (id, number, date, operation, client_order_number,
                            counterparty_id, contract_id, organization_id, ship_date, total)
values ('a0000000-0000-0000-0000-00000000f008', 'TEST-RETURN-001', '2026-11-13', 'sale', 'ЗК-RETURN-1',
        '66666666-6666-6666-6666-666666666601', 'ee000000-0000-0000-0000-000000000003', '55555555-5555-5555-5555-555555555501', '2026-11-20', 500);

insert into line (id, customer_order_id, operation, status, quantity,
        nomenclature_id, customer_id, contract_id, order_date,
        internal_order_number, process_id, process_step,
        sale_price, cost_price, rrc, norm_hours, coefficient,
        urgency, territory, comment, supplier_id, service_type_id)
values ('b0000000-0000-0000-0000-000000000008', 'a0000000-0000-0000-0000-00000000f008', 'sale', 'shipped', 1,
        '77777777-7777-7777-7777-777777777702', '66666666-6666-6666-6666-666666666601', 'ee000000-0000-0000-0000-000000000003',
        '2026-11-13', 'ВТ-RETURN-1', 'return', 1, 500, 340, 590,
        null, 1.25,
        'обычная', 'Москва', 'вернуть можно только отгруженное (N3): строка shipped + реальная отгрузка (expense) + shipment_doc_id',
        null, null)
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
values ('b0000000-0000-0000-0000-000000000008', 'ЗК-RETURN-1', 'Фильтр масляный', '1', 'FLT-OIL-001', 'шт', 'А123ВС777');
insert into line_mark (id, marked, marked_by_id) values ('b0000000-0000-0000-0000-000000000008', false, null)
on conflict (id) do update set marked = excluded.marked, marked_by_id = excluded.marked_by_id;

insert into shipment (id, number, status, operation, date, counterparty_id, warehouse_id)
values ('eeeeeeee-1111-1111-1111-111111111108', 'ОТ-RETURN-001', 'shipped', 'sale', current_date, '66666666-6666-6666-6666-666666666601', '44444444-4444-4444-4444-444444444401')
on conflict (id) do update set status = 'shipped';
update line set shipment_doc_id = 'eeeeeeee-1111-1111-1111-111111111108' where id = 'b0000000-0000-0000-0000-000000000008';
insert into stock_move (id, nomenclature_id, warehouse_id, cell_id, kind, quantity, line_id, comment)
values ('c1000000-0000-0000-0000-000000000008', '77777777-7777-7777-7777-777777777702', '44444444-4444-4444-4444-444444444401', '88888888-8888-8888-8888-888888888802',
        'receipt', 1, 'b0000000-0000-0000-0000-000000000008', 'Приход до отгрузки сида return'),
       ('c0000000-0000-0000-0000-000000000008', '77777777-7777-7777-7777-777777777702', '44444444-4444-4444-4444-444444444401', '88888888-8888-8888-8888-888888888802',
        'expense', 1, 'b0000000-0000-0000-0000-000000000008',
        'Отгрузка сида return — фактическое движение (N3, инвариант 4): возврат только по отгруженному')
on conflict (id) do update set kind = excluded.kind;
