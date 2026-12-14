CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE INDEX nomenclature_name_trgm_idx ON nomenclature USING gin (name gin_trgm_ops) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX nomenclature_article_trgm_idx ON nomenclature USING gin (article gin_trgm_ops) WHERE deleted_at IS NULL;
