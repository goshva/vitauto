alter table organization add column counterparty_id uuid unique references counterparty(id);
