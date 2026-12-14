-- В кластерах LC_CTYPE=C pg_trgm не выделяет триграммы кириллицы.
-- ASCII-ключ служит только для отбора. Точное совпадение проверяем по catalog_fold.
CREATE FUNCTION catalog_fold(text) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT translate(lower($1), 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ', 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя')
$$;
--> statement-breakpoint
CREATE FUNCTION catalog_key(text) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT translate(public.catalog_fold($1), 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя', 'abcdefghijklmnopqrstuvwxyz0123456')
$$;
--> statement-breakpoint
DROP INDEX nomenclature_name_trgm_idx;
--> statement-breakpoint
DROP INDEX nomenclature_article_trgm_idx;
--> statement-breakpoint
CREATE INDEX nomenclature_name_key_idx ON nomenclature USING gin (catalog_key(name) gin_trgm_ops) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX nomenclature_article_key_idx ON nomenclature USING gin (catalog_key(article) gin_trgm_ops) WHERE deleted_at IS NULL;
--> statement-breakpoint
ANALYZE nomenclature;
