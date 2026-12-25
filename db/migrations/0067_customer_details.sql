ALTER TABLE counterparty
  ADD COLUMN short_name text,
  ADD COLUMN ogrn text,
  ADD COLUMN bik text,
  ADD COLUMN bank_account text,
  ADD COLUMN legal_address text,
  ADD COLUMN contacts jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(contacts)='array');
--> statement-breakpoint
ALTER TABLE contract
  ADD COLUMN valid_until date,
  ADD COLUMN amount numeric(18,2) CHECK (amount>=0),
  ADD COLUMN ikz text,
  ADD CONSTRAINT contract_date_range CHECK (valid_until>=contract_date::date);
