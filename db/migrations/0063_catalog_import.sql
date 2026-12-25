ALTER TABLE nomenclature ADD COLUMN source_weight text;
--> statement-breakpoint
CREATE INDEX part_exact_idx ON nomenclature (catalog_fold(trim(article))) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX part_exact_name_idx ON nomenclature (catalog_fold(trim(name))) WHERE deleted_at IS NULL;
