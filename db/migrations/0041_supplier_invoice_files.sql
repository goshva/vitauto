ALTER TABLE invoice
  ADD COLUMN due_date date,
  ADD COLUMN file_name text,
  ADD COLUMN file_type text,
  ADD COLUMN file_data bytea,
  ADD CONSTRAINT invoice_file_complete CHECK (
    (file_name IS NULL AND file_type IS NULL AND file_data IS NULL) OR
    (file_name IS NOT NULL AND file_type IS NOT NULL AND file_data IS NOT NULL
     AND octet_length(file_data) BETWEEN 1 AND 5242880)
  );
