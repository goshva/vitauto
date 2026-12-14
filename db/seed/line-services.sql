-- Расценки демонстрационные. Ручные изменения каталога и выбора услуг сохраняем.
insert into service_kind(id,kind,name,norm_hours,customer_price,hourly_rate,active) values
 ('ed000000-0000-0000-0000-000000000006','repair-labor','Установка детали',1.50,3600,950,true),
 ('ed000000-0000-0000-0000-000000000007','repair-labor','Проверка после установки',0.50,1200,850,true)
on conflict do nothing;

with examples(number,services) as (values
 ('ВТ-HAPPY-1',array[1,7]),('ПРОВ-happy-1',array[6,7]),
 ('ПОЛН-happy-01',array[6,7]),('ПОЛН-happy-03',array[6]),
 ('ПОЛН-happy-09',array[6,7]),('ПОЛН-happy-10',array[1,7]),
 ('ВИТ-HAPPY-01',array[1,7]),('ВИТ-HAPPY-06',array[1,7]))
insert into line_service(line_id,service_id)
select l.id,s.id from examples e cross join lateral unnest(e.services) as item(num)
join service_kind s on s.id=('ed000000-0000-0000-0000-'||lpad(item.num::text,12,'0'))::uuid
join line l on l.internal_order_number=e.number and l.process_id='happy' and l.operation='sale' and not l.deleted
where s.active and s.deleted_at is null and l.service_type_id is null and l.norm_hours is null
  and l.status in ('new','acceptance','to_stock','assembly')
  and not exists(select 1 from line_service a where a.line_id=l.id)
  and not exists(select 1 from audit_log a where a.entity='line' and a.entity_id=l.id and a.field='line_service' and a.at>=l.created_at)
  and not exists(select 1 from mechanic_plan p where p.line_id=l.id)
on conflict do nothing;
