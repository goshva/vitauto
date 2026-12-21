CREATE TABLE order_reminder (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references customer_order(id),
  author_id uuid not null references app_user(id),
  assignee_id uuid not null references app_user(id),
  title text not null check(length(trim(title)) between 1 and 240),
  due_at timestamptz not null,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  done_by uuid references app_user(id),
  cancelled_at timestamptz,
  cancelled_by uuid references app_user(id),
  check (cancelled_at is null or done_at is null)
);
--> statement-breakpoint
CREATE INDEX order_reminder_due ON order_reminder(assignee_id,due_at) WHERE done_at IS NULL AND cancelled_at IS NULL;
--> statement-breakpoint
CREATE TABLE invoice_allocation (
  id uuid primary key,
  invoice_id uuid not null references invoice(id),
  line_id uuid not null references line(id),
  amount numeric(15,2) not null check(amount>0),
  author_id uuid not null references app_user(id),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid references app_user(id)
);
--> statement-breakpoint
CREATE INDEX allocation_invoice ON invoice_allocation(invoice_id) WHERE cancelled_at IS NULL;
--> statement-breakpoint
CREATE INDEX allocation_line ON invoice_allocation(line_id) WHERE cancelled_at IS NULL;
--> statement-breakpoint
CREATE TABLE return_item (
  return_id uuid not null references return_order(id),
  line_id uuid not null references line(id),
  quantity numeric(15,3) not null check(quantity>0),
  prior_status text not null,
  supplier_id uuid references counterparty(id),
  supplier_order_id uuid references supplier_order(id),
  issued_at timestamptz,
  issued_by uuid references app_user(id),
  primary key(return_id,line_id)
);
--> statement-breakpoint
CREATE INDEX return_item_line ON return_item(line_id);
--> statement-breakpoint
CREATE VIEW line_allocations AS
  select a.line_id,
    coalesce(sum(a.amount) filter(where i.kind='outgoing'),0) as "customerPaid",
    coalesce(sum(a.amount) filter(where i.kind='incoming'),0) as "supplierPaid"
  from invoice_allocation a join invoice i on i.id=a.invoice_id
  where a.cancelled_at is null and i.deleted_at is null and i.status='paid' and i.paid_at is not null
  group by a.line_id;

--> statement-breakpoint
ALTER TABLE return_order ADD COLUMN source_return_id uuid references return_order(id);
--> statement-breakpoint
CREATE UNIQUE INDEX supplier_return_source ON return_order(source_return_id) WHERE deleted_at IS NULL;
