SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.line ADD CONSTRAINT line_supplier_order_fk
  FOREIGN KEY (supplier_order_id) REFERENCES public.supplier_order(id)
  ON DELETE NO ACTION DEFERRABLE INITIALLY IMMEDIATE;
