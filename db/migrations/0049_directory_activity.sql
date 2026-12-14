ALTER TABLE "brand" ADD COLUMN inactive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "unit" ADD COLUMN inactive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "nomenclature" ADD COLUMN inactive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "car" ADD COLUMN inactive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN inactive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "warehouse" ADD COLUMN inactive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "warehouse_zone" ADD COLUMN inactive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "storage_cell" ADD COLUMN inactive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "payment_form" ADD COLUMN inactive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "department" ADD COLUMN inactive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "employee" ADD COLUMN inactive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "maintenance_rule" ADD COLUMN inactive boolean NOT NULL DEFAULT false;
