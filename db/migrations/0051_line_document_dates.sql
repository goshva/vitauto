ALTER TABLE line ADD COLUMN IF NOT EXISTS assembly_sent_at timestamp;
--> statement-breakpoint
CREATE OR REPLACE VIEW "line_view" AS
SELECT l.id,
    l.operation,
    l.customer_order_id,
    COALESCE(m.marked, false) AS marked,
    l.position AS "order",
    l.signed_original AS "signedOriginal",
    sh.date AS "shipmentDate",
    sh.number AS "shipmentNumber",
    l.order_date AS "orderDate",
    l.internal_order_number AS "internalOrderNumber",
    f.client_order_number AS "clientOrderNumber",
    cust.name AS customer,
    ct.name AS contract,
    coalesce(jobs.names,sk.name,case when l.operation='sale' and l.norm_hours is null then 'Без услуги' end) AS "serviceType",
    sup.name AS supplier,
    f.fact_name AS "factName",
    f.fact_article AS "factArticle",
    f.fact_qty AS "factQty",
    f.fact_unit AS "factUnit",
    f.vehicle_plate AS "vehiclePlate",
    l.urgency,
    l.territory,
    n.name AS nomenclature,
    n.article AS "nomenclatureArticle",
    n.code AS "nomenclatureCode",
    u.name AS "nomenclatureUnit",
    l.quantity,
    COALESCE(sb.on_hand, (0)::numeric) AS "stockQty",
    COALESCE(sb.reserved, (0)::numeric) AS "reserveQty",
    coalesce(transit.quantity,0::numeric) AS "inTransitQty",
    b.name AS batch,
    l.status,
    sc.code AS "stockCell",
    l.cost_price AS "costPrice",
    (COALESCE(l.quantity, (0)::numeric) * COALESCE(l.cost_price, (0)::numeric)) AS "costSum",
    l.rrc,
    l.norm_hours AS "normHours",
        COALESCE(l.coefficient,
              CASE
            WHEN (COALESCE(l.cost_price, (0)::numeric) = (0)::numeric) THEN NULL::numeric
            ELSE round((l.sale_price / l.cost_price), 3)
        END) AS coefficient,
    l.sale_price AS "salePrice",
    (COALESCE(l.quantity, (0)::numeric) * COALESCE(l.sale_price, (0)::numeric)) AS "saleSum",
    ( SELECT ca.value_value
           FROM car_attribute ca
          WHERE (ca.car_id = coalesce(l.car_id, sh.car_id) AND ca.attr_kind = 'brand'::text)) AS brand,
    ( SELECT ca.value_value
           FROM car_attribute ca
          WHERE (ca.car_id = coalesce(l.car_id, sh.car_id) AND ca.attr_kind = 'model'::text)) AS model,
    ( SELECT ca.value_value
           FROM car_attribute ca
          WHERE (ca.car_id = coalesce(l.car_id, sh.car_id) AND ca.attr_kind = 'aggregate'::text)) AS aggregate,
    ( SELECT ca.value_value
           FROM car_attribute ca
          WHERE (ca.car_id = coalesce(l.car_id, sh.car_id) AND ca.attr_kind = 'plate'::text)) AS plate,
    ( SELECT ca.value_value
           FROM car_attribute ca
          WHERE (ca.car_id = coalesce(l.car_id, sh.car_id) AND ca.attr_kind = 'chassis'::text)) AS chassis,
    ( SELECT ca.value_value
           FROM car_attribute ca
          WHERE (ca.car_id = coalesce(l.car_id, sh.car_id) AND ca.attr_kind = 'vin'::text)) AS vin,
    ( SELECT ca.value_value
           FROM car_attribute ca
          WHERE (ca.car_id = coalesce(l.car_id, sh.car_id) AND ca.attr_kind = 'engine'::text)) AS engine,
    l.comment,
    l.comment2,
    (l.coefficient IS NULL) AS "coefficientCalculated",
    so.date AS "supplierOrderDate",
    so.receipt_date AS "supplierExpectedDate",
    CASE WHEN r.posted THEN r.date END AS "actualReceiptDate",
    inv.date AS "invoiceDate",
    l.assembly_sent_at AS "assemblySentDate"
   FROM (select base.*,row_number() over(order by base.order_date,base.id) as position
         from line base where not base.deleted) l
     left join line_fact f on f.id = l.id
     left join line_mark m on m.id = l.id
     left join shipment sh on sh.id = l.shipment_doc_id
     left join supplier_order so on so.id = l.supplier_order_id and so.deleted_at is null
     left join receipt r on r.id = l.receipt_id and r.deleted_at is null
     left join lateral (select i.date from invoice i where i.supplier_order_id=so.id and i.deleted_at is null order by i.date desc,i.id desc limit 1) inv on true
     left join nomenclature n on n.id = l.nomenclature_id
     left join unit u on u.id = n.unit_id
     left join counterparty cust on cust.id = l.customer_id
     left join counterparty sup on sup.id = l.supplier_id
     left join contract ct on ct.id = l.contract_id
     left join (
       select ids.line_id,string_agg(coalesce(p.service_name,s.name),', ' order by s.name,s.id) names
       from (select line_id,service_id from line_service
             union select line_id,service_id from mechanic_plan where cancelled_at is null) ids
       join service_kind s on s.id=ids.service_id
       left join mechanic_plan p on p.line_id=ids.line_id and p.service_id=ids.service_id and p.cancelled_at is null
       group by ids.line_id
     ) jobs on jobs.line_id=l.id
     left join service_kind sk on sk.id = l.service_type_id
     left join batch b on b.id = l.batch_id
     left join storage_cell sc on sc.id = l.cell_id
     left join stock_balance sb on sb.nomenclature_id=l.nomenclature_id
       and sb.warehouse_id is not distinct from l.warehouse_id
       and sb.cell_id is not distinct from l.cell_id
       and sb.batch_id is not distinct from l.batch_id
  -- При наличии дочерней закупки в пути учитываем её количество один раз.
  LEFT JOIN (
    select t.nomenclature_id,sum(t.quantity) quantity
      from line t where not t.deleted and t.status='in_transit'
        and not exists (select 1 from line child where child.parent_line_id=t.id
          and child.operation='purchase' and child.status='in_transit'
          and child.nomenclature_id=t.nomenclature_id and not child.deleted)
      group by t.nomenclature_id
  ) transit on transit.nomenclature_id=l.nomenclature_id;

