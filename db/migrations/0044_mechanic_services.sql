ALTER TABLE service_kind
  ADD COLUMN kind text NOT NULL DEFAULT 'general',
  ADD COLUMN active boolean NOT NULL DEFAULT true,
  ADD COLUMN norm_hours numeric(7,2),
  ADD COLUMN hourly_rate numeric(12,2),
  ADD COLUMN customer_price numeric(12,2),
  ADD CONSTRAINT valid_labor CHECK (kind <> 'repair-labor' OR
    (norm_hours IS NOT NULL AND norm_hours>0 AND hourly_rate IS NOT NULL AND hourly_rate>=0
     AND customer_price IS NOT NULL AND customer_price>=0 AND trim(name)<>''));
--> statement-breakpoint
CREATE UNIQUE INDEX labor_name ON service_kind(lower(trim(name)))
 WHERE kind='repair-labor' AND deleted_at IS NULL;
--> statement-breakpoint
-- План сохраняет расценки на момент назначения. Цена самой детали не меняется.
CREATE TABLE mechanic_plan (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL REFERENCES line(id),
  service_id uuid NOT NULL REFERENCES service_kind(id),
  mechanic_id uuid NOT NULL REFERENCES app_user(id),
  planned_date date NOT NULL,
  service_name text NOT NULL,
  norm_hours numeric(7,2) NOT NULL CHECK(norm_hours>0),
  hourly_rate numeric(12,2) NOT NULL,
  customer_price numeric(12,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX mechanic_plan_open ON mechanic_plan(line_id,service_id) WHERE cancelled_at IS NULL;
