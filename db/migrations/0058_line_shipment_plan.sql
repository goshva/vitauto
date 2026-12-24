ALTER TABLE public.line
  ADD COLUMN planned_shipment_date date,
  ADD COLUMN planned_shipment_number varchar(100),
  ADD CONSTRAINT line_shipment_plan_unlinked CHECK (
    (planned_shipment_date IS NULL AND planned_shipment_number IS NULL)
    OR (shipment_doc_id IS NULL AND operation IS NOT DISTINCT FROM 'sale')
  );
