CREATE TABLE line_service (
  line_id uuid NOT NULL REFERENCES line(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES service_kind(id),
  PRIMARY KEY(line_id,service_id)
);
--> statement-breakpoint
-- Одно задание на каждую назначенную работу. Публикация вместе с проведением
-- поступления, снятие с плана возвращает работу в очередь без дублей.
CREATE VIEW mechanic_part AS
SELECT l.id FROM line l
JOIN nomenclature n ON n.id=l.nomenclature_id AND n.kind='good' AND n.deleted_at IS NULL
WHERE l.operation='sale' AND NOT l.deleted AND l.quantity>0
  AND l.status IN ('acceptance','to_stock','reserve','assembly','ready_to_ship')
  AND (EXISTS (SELECT 1 FROM receipt r WHERE r.id=l.receipt_id AND r.posted AND r.deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM stock_move m WHERE m.line_id=l.id AND m.nomenclature_id=l.nomenclature_id
      GROUP BY m.line_id HAVING sum(CASE WHEN kind IN ('receipt','return','transfer_in') THEN quantity
        WHEN kind IN ('expense','transfer_out','write_off') THEN -quantity ELSE 0 END)>0
      OR sum(CASE kind WHEN 'reserve' THEN quantity WHEN 'unreserve' THEN -quantity ELSE 0 END)>0))
;
--> statement-breakpoint
CREATE VIEW mechanic_task AS
SELECT a.line_id,a.service_id FROM line_service a
JOIN mechanic_part m ON m.id=a.line_id
JOIN service_kind s ON s.id=a.service_id AND s.kind='repair-labor' AND s.active AND s.deleted_at IS NULL
WHERE NOT EXISTS (SELECT 1 FROM mechanic_plan p WHERE p.line_id=a.line_id
    AND p.service_id=a.service_id AND p.cancelled_at IS NULL);
