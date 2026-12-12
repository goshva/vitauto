ALTER TABLE nomenclature ADD COLUMN analog_code text;
--> statement-breakpoint
CREATE INDEX nomenclature_analog_code_idx ON nomenclature (analog_code) WHERE analog_code IS NOT NULL;
