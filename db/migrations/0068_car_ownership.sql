ALTER TABLE car
  ADD COLUMN employee_id uuid REFERENCES employee(id),
  ADD COLUMN customer_id uuid REFERENCES counterparty(id),
  ADD CONSTRAINT car_single_owner CHECK (employee_id IS NULL OR customer_id IS NULL);
--> statement-breakpoint
CREATE UNIQUE INDEX car_employee_unique ON car(employee_id)
  WHERE employee_id IS NOT NULL AND deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX car_customer_idx ON car(customer_id) WHERE deleted_at IS NULL;

