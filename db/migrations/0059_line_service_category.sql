-- Классификация строки независима от работ механика и типа работы в заказе-наряде.
ALTER TABLE line ADD COLUMN service_category_id uuid REFERENCES service_kind(id);
--> statement-breakpoint
INSERT INTO service_kind(kind,code,name) VALUES
  ('line-type','1','Заказ-наряд'),
  ('line-type','2','Товар'),
  ('line-type','3','Ремонт'),
  ('line-type','4','Инструмент');
