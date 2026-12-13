-- Изолированная серия для демобазы. Постоянные таблицы только пополняются.
-- Небольшой каталог для развёртывания без полной выгрузки склада.
insert into nomenclature(id,code,name,article,unit_id,kind)
select md5('mix/item/'||k)::uuid,'СБ-'||k,title,'SB-'||k,'77777777-7777-7777-7777-7777777777a1','good'
from unnest(array['Комплект колец поршневых','Прокладка клапанной крышки','Подшипник генератора',
 'Ремень привода генератора','Ролик натяжителя','Шланг тормозной передний','Колодки тормозные задние',
 'Диск тормозной передний','Опора шаровая нижняя','Втулка стабилизатора','Наконечник рулевой правый',
 'Амортизатор передний','Насос водяной','Датчик давления масла','Патрубок радиатора',
 'Корпус термостата','Крышка расширительного бачка','Сальник коленвала передний','Фильтр топливный тонкой очистки',
 'Прокладка впускного коллектора']) with ordinality t(title,k)
where (select count(*) from (select distinct lower(trim(name)) from nomenclature
  where kind='good' and deleted_at is null and article is not null and name<>'' limit 15) n)<15
on conflict(id) do nothing;

-- Для полного каталога собираем заказ в рамках одной марки или модели.
-- На малом справочнике без привязки к машинам используем общий набор.
create temp table mix_parts on commit drop as
with catalog as (
  select distinct on (lower(trim(n.name))) n.id,n.name,n.article,u.name as unit,
    substring(upper(n.name) from '(ГАЗ-3302|ВАЗ-2110|КАМАЗ|МТЗ|FORD TRANSIT|RENAULT LOGAN|ВАЗ-2108|УАЗ-3163|HYUNDAI SOLARIS|KIA RIO|FORD FOCUS|ГАЗЕЛЬ NEXT|ВАЗ-2121|ГАЗ-3110|УАЗ-452|ВАЗ-2101|ГАЗ-53|ВАЗ-2107)') model
  from nomenclature n join unit u on u.id=n.unit_id
  where n.kind='good' and n.deleted_at is null and nullif(trim(n.article),'') is not null and trim(n.name)<>''
  order by lower(trim(n.name)),n.id
), unique_articles as (
  select distinct on(model,upper(trim(article))) * from catalog order by model,upper(trim(article)),id
), ranked as (
  select *,row_number() over(partition by model order by id)::int pos,
    count(*) over(partition by model)::int available from unique_articles
)
select dense_rank() over(order by model) as model_no,* from ranked
where available>=15 and (model is not null or not exists(select 1 from ranked where model is not null and available>=15));
create unique index on mix_parts(model_no,pos);
analyze mix_parts;
create temp table mix_models on commit drop as select distinct model_no,available from mix_parts;
analyze mix_models;

create temp table mix_orders on commit drop as
with clients as (
  select row_number() over(order by id) pos,id as contract,counterparty_id as customer from contract
  where kind='customer' and deleted_at is null and counterparty_id is not null
)
select p.*,md5('mix/'||number)::uuid oid,md5('mix/po/'||number)::uuid po,
  md5('mix/receipt/'||number)::uuid receipt,md5('mix/shipment/'||number)::uuid shipment,
  md5('mix/batch/'||number)::uuid batch,
  current_date-case when idx<=4 then 5 when scenario='history' then 14+idx%165 else 5+idx%9 end as day,
  c.customer,c.contract,'66666666-6666-6666-6666-666666666604'::uuid as supplier,
  'ee000000-0000-0000-0000-000000000004'::uuid as supply_contract,
  '55555555-5555-5555-5555-555555555501'::uuid as org,
  '44444444-4444-4444-4444-444444444401'::uuid as warehouse,
  '11111111-aaaa-1111-1111-111111111102'::uuid as manager,
  '11111111-aaaa-1111-1111-111111111103'::uuid as keeper
from mix_plan p join clients c on c.pos=1+(p.idx-1)%(select count(*) from clients);
analyze mix_orders;

-- На M7 до последней оплаты сохраняется «Заказан». Поступившие позиции
-- обретают партию и ячейку, по остальным нет прихода и складского резерва.
create temp table mix_lines on commit drop as
with positions as (
  select o.*,j, j<=buy as bought,case when j<=buy then 'happy' else 'stock' end route,
    case
      when scenario='payment' then case when j<=buy then 'M7' else 'M3' end
      when scenario='delivery' and j<=buy then case when j<=buy/2 then 'K2' else 'P2' end
      when scenario='picking' then case when j<=size/2 then 'M11' else 'K3' end
      when scenario='shipment' then case when j<=size/2 then 'K5' else 'M11' end
      when scenario='history' then 'M15'
      else case when j%2=0 then 'M9' else 'M11' end
    end node,
    md5('mix/sale/'||number||'/'||j)::uuid lid,md5('mix/buy/'||number||'/'||j)::uuid bid,
    1+((idx+j*7)%4) as qty,180+((idx*53+j*137)%2500) as cost,
    part.id as product,part.name,part.article,part.unit
  from mix_orders o cross join lateral generate_series(1,o.size) as j
  join mix_models m on m.model_no=1+((o.idx-1)%(select count(*) from mix_models))
  join mix_parts part on part.model_no=m.model_no and part.pos=1+((o.idx*17+j-1)%m.available)
)
select p.*,s.step,case when node='M7' then 'ordered' else s.state end as state,
  round(cost*1.35,2) as price, node not in ('M7','P2') as stocked,
  node in ('M15','K5') as dispatched,
  s.step_cell as cell
from positions p join mix_steps s using(route,node);
analyze mix_lines;

create temp table mix_totals on commit drop as
select oid,sum(qty*price) as sales,sum(qty*cost) filter(where bought) as purchases,
  sum(qty*cost) filter(where bought and stocked) as received,
  sum(qty*price) filter(where dispatched) as shipped
from mix_lines group by oid;

insert into customer_order(id,number,client_order_number,date,operation,status,counterparty_id,contract_id,organization_id,ship_date,total,author_id)
select oid,number,number,day,'sale',case when scenario='history' then 'closed' else 'in_work' end,
  customer,contract,org,day+5,sales,manager
from mix_orders join mix_totals using(oid);

insert into supplier_order(id,number,date,operation,status,customer_order_id,counterparty_id,contract_id,organization_id,receipt_date,total,author_id)
select po,'ЗП-'||number,day,'purchase',case when received=purchases then 'received' else 'confirmed' end,
  oid,supplier,supply_contract,org,day+3,purchases,manager
from mix_orders join mix_totals using(oid) where purchases>0;

-- Два реальных входящих счёта на аванс и остаток, без округления сверх суммы заказа.
insert into invoice(id,number,date,due_date,kind,status,supplier_order_id,counterparty_id,organization_id,amount,paid_at,author_id,comment)
select md5('mix/bill/'||number||'/'||i)::uuid,'СЧ-'||number||'-'||i,day,day+case when i=1 then 1 else 7 end,
  'incoming',case when i=1 then 'paid' else 'sent' end,po,supplier,org,
  case when scenario<>'payment' then purchases when i=1 then round(purchases*0.4,2) else purchases-round(purchases*0.4,2) end,
  case when i=1 then day+1 end,manager,case when scenario='payment' then case when i=1 then 'Аванс' else 'Остаток' end else 'Полная оплата' end
from mix_orders join mix_totals using(oid) cross join lateral generate_series(1,case when scenario='payment' then 2 else 1 end) i
where purchases>0;

insert into receipt(id,number,date,operation,counterparty_id,organization_id,contract_id,warehouse_id,posted,total,author_id)
select receipt,'УПД-'||number,day+2,'purchase',supplier,org,supply_contract,warehouse,true,received,keeper
from mix_orders join mix_totals using(oid) where received>0;

insert into shipment(id,number,date,status,operation,customer_order_id,counterparty_id,contract_id,organization_id,warehouse_id,total,author_id)
select shipment,'ОТ-'||number,day+4,case when scenario='history' then 'closed' else 'shipped' end,
 'sale',oid,customer,contract,org,warehouse,shipped,keeper
from mix_orders join mix_totals using(oid) where shipped>0;

insert into batch(id,code,name,batch_no,supplier_id)
select distinct batch,'П-'||number,'Партия '||number,number,supplier from mix_lines where stocked
on conflict(id) do nothing;

insert into line(id,operation,customer_order_id,internal_order_number,order_date,customer_id,contract_id,author_id,
  process_id,process_step,status,nomenclature_id,quantity,cost_price,sale_price,rrc,coefficient,
  warehouse_id,cell_id,zone_id,batch_id,supplier_order_id,supplier_id,shipment_doc_id,signed_original,comment)
select lid,'sale',oid,number,day,customer,contract,manager,route,step,state,product,qty,cost,price,cost,1.35,
  warehouse,cell,(select zone_id from storage_cell where id=cell),case when stocked then batch end,case when bought then po end,case when bought then supplier end,
  case when dispatched then shipment end,scenario='history',
  case scenario when 'payment' then 'Частичная оплата · аванс 40%' when 'delivery' then 'Частичная поставка'
    when 'picking' then 'Частичная комплектация' when 'shipment' then 'Частичная отгрузка'
    when 'assembly' then 'Комплектация по позициям' else 'Заказ выполнен' end
from mix_lines;

-- Приход оформлен на закупочную строку, расход и резерв на продажу.
insert into line(id,parent_line_id,operation,customer_order_id,internal_order_number,order_date,customer_id,contract_id,author_id,
  process_id,process_step,status,nomenclature_id,quantity,cost_price,warehouse_id,cell_id,zone_id,batch_id,supplier_order_id,supplier_id,receipt_id)
select bid,lid,'purchase',oid,number,day,customer,supply_contract,manager,'happy',s.step,
  case when stocked then 'to_stock' else p.state end,product,qty,cost,warehouse,cell,(select zone_id from storage_cell where id=cell),case when stocked then batch end,
  po,supplier,case when stocked then receipt end
from mix_lines p join mix_steps s on s.route='happy' and s.node=case when p.stocked then 'K2' else p.node end
where bought;

insert into line_fact(id,client_order_number,fact_name,fact_article,fact_qty,fact_unit)
select lid,number,name,article,qty::text,unit from mix_lines;
insert into line_mark(id,marked)
select lid,false from mix_lines union all select bid,false from mix_lines where bought;

insert into stock_move(id,line_id,nomenclature_id,warehouse_id,cell_id,batch_id,kind,quantity,created_at,author_id,comment)
select md5(lid::text||'/'||event)::uuid,case when event='receipt' and bought then bid else lid end,
  product,warehouse,cell,batch,event,qty,day+offset_time,
  case when event in ('reserve','unreserve') then manager else keeper end,number
from mix_lines cross join lateral (values
  ('receipt',case when bought then interval '2 days' else interval '-1 day' end),
  ('reserve',interval '2 days 1 hour'),('unreserve',interval '3 days 23 hours'),('expense',interval '4 days')
) as events(event,offset_time)
where stocked and (event='receipt' or (node<>'K2' and (event='reserve' or dispatched)));

-- Завершённое размещение закупки не должно попадать в очередь кладовщика повторно.
insert into step_evidence(id,line_id,process_id,process_step,document_title,actor_id,created_at,reference)
select md5(bid::text||'/posted')::uuid,bid,'happy',s.step,'Поступление (УПД)',keeper,day+2,receipt::text
from mix_lines cross join mix_steps s where s.route='happy' and s.node='K2' and bought and stocked;

-- Такой же снимок, как при передаче с M9 из карточки. К3 подтверждён только для реально собранных позиций.
with tasks as (
  select p.*,md5(lid::text||'/task')::uuid task_id,
    jsonb_build_object('internalOrderNumber',p.number,'clientOrderNumber',p.number,'customer',c.name,
      'stockCell',sc.code,'batch',b.name,'nomenclatureArticle',p.article,'nomenclature',p.name,
      'factName',p.name,'factArticle',p.article,'nomenclatureUnit',p.unit,'quantity',p.qty::numeric(10,2)::text) snapshot
  from mix_lines p join counterparty c on c.id=p.customer join mix_steps pick on pick.route=p.route and pick.node='M9'
  join storage_cell sc on sc.id=pick.step_cell join batch b on b.id=p.batch
  where p.node in ('K3','M11','K5','M15')
)
insert into step_evidence(id,line_id,process_id,process_step,document_title,actor_id,created_at,reference)
select task_id,lid,t.route,s.step,'Задание на комплектацию',manager,day+3,snapshot::text
from tasks t join mix_steps s on s.route=t.route and s.node='M9'
union all
select md5(lid::text||'/done')::uuid,lid,t.route,s.step,'Электронное подтверждение комплектации',keeper,
  day+interval '3 days 2 hours',(snapshot||jsonb_build_object('task',task_id))::text
from tasks t join mix_steps s on s.route=t.route and s.node='K3' where t.node<>'K3';
