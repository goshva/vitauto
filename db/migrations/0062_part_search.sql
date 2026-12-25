ALTER TABLE nomenclature ADD COLUMN additional_article text,
  ADD COLUMN manufacturer_article text, ADD COLUMN cross_article text;
--> statement-breakpoint
CREATE FUNCTION part_key(text) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT nullif(regexp_replace(public.catalog_fold($1), '[[:space:].–—‐‑-]+', '', 'g'), '')
$$;
--> statement-breakpoint
CREATE INDEX part_article_idx ON nomenclature (part_key(article)) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX part_extra_idx ON nomenclature (part_key(additional_article)) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX part_factory_idx ON nomenclature (part_key(manufacturer_article)) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX part_cross_idx ON nomenclature (part_key(cross_article)) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX part_supplier_idx ON nomenclature (part_key(ext_code)) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX part_reverse_idx ON nomenclature (analog_id) WHERE deleted_at IS NULL;
