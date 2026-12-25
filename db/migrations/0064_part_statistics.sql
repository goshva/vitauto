-- nomenclature_analog_idx already covers all non-null reverse references.
DROP INDEX part_reverse_idx;
--> statement-breakpoint
-- Partial indexes do not supply selectivity estimates for these expressions.
CREATE STATISTICS part_article_stats ON (part_key(article)) FROM nomenclature;
--> statement-breakpoint
CREATE STATISTICS part_factory_stats ON (part_key(manufacturer_article)) FROM nomenclature;
--> statement-breakpoint
CREATE STATISTICS part_extra_stats ON (part_key(additional_article)) FROM nomenclature;
--> statement-breakpoint
CREATE STATISTICS part_cross_stats ON (part_key(cross_article)) FROM nomenclature;
--> statement-breakpoint
CREATE STATISTICS part_supplier_stats ON (part_key(ext_code)) FROM nomenclature;
--> statement-breakpoint
CREATE STATISTICS part_exact_stats ON (catalog_fold(trim(article))) FROM nomenclature;
--> statement-breakpoint
CREATE STATISTICS part_name_stats ON (catalog_fold(trim(name))) FROM nomenclature;
--> statement-breakpoint
ANALYZE nomenclature;
