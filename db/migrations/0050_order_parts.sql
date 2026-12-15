-- Подзаказ разделяет маршруты, не меняя реквизиты клиентского документа.
CREATE SEQUENCE line_part_number;
--> statement-breakpoint
CREATE TABLE line_order_part (
  line_id uuid PRIMARY KEY REFERENCES line(id) ON DELETE CASCADE,
  part_no bigint NOT NULL CHECK(part_no >= 0),
  inherited_key text
);
--> statement-breakpoint
CREATE VIEW line_order_scope AS
SELECT l.id, l.operation, l.status,
  coalesce(p.inherited_key, md5(jsonb_build_array(l.operation,
    CASE
      WHEN l.operation='purchase' AND l.supplier_order_id IS NOT NULL THEN 'supplier:' || l.supplier_order_id
      WHEN l.customer_order_id IS NOT NULL THEN 'customer:' || l.customer_order_id
      WHEN l.work_order_id IS NOT NULL THEN 'work:' || l.work_order_id
      WHEN nullif(trim(l.internal_order_number),'') IS NOT NULL THEN concat('internal:',l.customer_id,':',trim(l.internal_order_number))
      WHEN l.customer_id IS NOT NULL AND nullif(trim(f.client_order_number),'') IS NOT NULL
        THEN concat('client:',l.customer_id,':',trim(f.client_order_number))
      ELSE 'line:' || l.id END)::text)) AS order_key,
  coalesce(p.part_no,0) AS part_no,
  l.status NOT IN ('closed','cancelled','refused') AS active
FROM line l LEFT JOIN line_fact f ON f.id=l.id
LEFT JOIN line_order_part p ON p.line_id=l.id
WHERE NOT l.deleted;
