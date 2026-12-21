-- Одна активная запись для одних условий. Архив сохраняет исходные ID и даты.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
LOCK TABLE line, supplier_offer IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
CREATE TEMP TABLE merged_offer_ids ON COMMIT DROP AS
  SELECT id, first_value(id) OVER (
    PARTITION BY nomenclature_id, supplier_id, price, delivery_days
    ORDER BY EXISTS (SELECT 1 FROM line l WHERE l.supplier_offer_id=o.id) DESC,
      actual_from DESC, created_at DESC, id
  ) AS keeper
  FROM supplier_offer o WHERE deleted_at IS NULL;
--> statement-breakpoint
UPDATE line l SET supplier_offer_id=m.keeper, version=l.version+1, updated_at=now()
  FROM merged_offer_ids m WHERE l.supplier_offer_id=m.id AND m.id<>m.keeper;
--> statement-breakpoint
UPDATE supplier_offer o SET deleted_at=now(), updated_at=now(), version=o.version+1
  FROM merged_offer_ids m WHERE o.id=m.id AND m.id<>m.keeper;
--> statement-breakpoint
CREATE UNIQUE INDEX supplier_offer_active_terms
  ON supplier_offer(nomenclature_id,supplier_id,price,delivery_days)
  WHERE deleted_at IS NULL AND delivery_days IS NOT NULL;
--> statement-breakpoint
-- Срок не указан и отгрузка день в день (0) — разные варианты.
CREATE UNIQUE INDEX supplier_offer_active_undated
  ON supplier_offer(nomenclature_id,supplier_id,price)
  WHERE deleted_at IS NULL AND delivery_days IS NULL;
