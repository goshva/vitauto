CREATE TABLE package_type (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
  inactive boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX package_type_name_idx ON package_type (catalog_fold(trim(name))) WHERE deleted_at IS NULL;
--> statement-breakpoint
INSERT INTO package_type(name) VALUES ('Бочка'),('Канистра'),('Бухта');
--> statement-breakpoint
ALTER TABLE nomenclature ADD COLUMN source_full_name text, ADD COLUMN additional_name text,
  ADD COLUMN stock_enabled boolean NOT NULL DEFAULT true, ADD COLUMN divisible boolean NOT NULL DEFAULT false,
  ADD COLUMN package_type_id uuid REFERENCES package_type(id), ADD COLUMN package_quantity numeric(15,3),
  ADD COLUMN package_unit_id uuid REFERENCES unit(id), ADD COLUMN storage_cell_id uuid REFERENCES storage_cell(id),
  ADD COLUMN origin_country text, ADD COLUMN affiliation text, ADD COLUMN applicability_fact text,
  ADD CONSTRAINT package_amount_valid CHECK ((package_quantity IS NULL)=(package_unit_id IS NULL)
    AND (package_quantity IS NULL OR package_quantity>0));
--> statement-breakpoint
CREATE SEQUENCE product_code_seq;
--> statement-breakpoint
CREATE UNIQUE INDEX product_generated_code_idx ON nomenclature(code) WHERE code LIKE 'N-%' AND deleted_at IS NULL;
--> statement-breakpoint
CREATE FUNCTION product_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE candidate text;
BEGIN
  IF NEW.kind='good' AND nullif(trim(NEW.code),'') IS NULL THEN
    LOOP
      candidate := 'N-' || to_char(nextval('product_code_seq'),'FM000000000000');
      EXIT WHEN NOT EXISTS (SELECT FROM nomenclature WHERE code=candidate);
    END LOOP;
    NEW.code := candidate;
  END IF;
  IF NEW.kind='good' AND nullif(trim(NEW.full_name),'') IS NULL THEN
    NEW.full_name := concat_ws(' ',NEW.name,NEW.additional_name,NEW.article,NEW.additional_article,
      (SELECT name FROM package_type WHERE id=NEW.package_type_id),
      trim_scale(NEW.package_quantity)::text,(SELECT name FROM unit WHERE id=NEW.package_unit_id));
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER product_defaults BEFORE INSERT OR UPDATE OF code,full_name ON nomenclature
FOR EACH ROW EXECUTE FUNCTION product_defaults();
