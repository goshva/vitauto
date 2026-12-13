CREATE TABLE zone_task (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL REFERENCES line(id) ON DELETE CASCADE,
  process_id text NOT NULL, process_step integer NOT NULL,
  nomenclature_id uuid NOT NULL, quantity numeric(15,3) NOT NULL CHECK(quantity>0),
  warehouse_id uuid NOT NULL, batch_id uuid, source_cell uuid, target_cell uuid NOT NULL,
  target_zone uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  seen_by uuid, seen_at timestamptz, done_by uuid, done_at timestamptz,
  CHECK (source_cell IS DISTINCT FROM target_cell),
  CHECK (done_at IS NULL OR (seen_at IS NOT NULL AND seen_by = done_by))
);
--> statement-breakpoint
CREATE UNIQUE INDEX zone_task_open ON zone_task(line_id) WHERE done_at IS NULL;
--> statement-breakpoint
CREATE INDEX zone_task_history ON zone_task(line_id,created_at DESC);
--> statement-breakpoint
-- Внутренний перенос не является отгрузкой клиенту или поступлением от поставщика.
CREATE OR REPLACE VIEW stock_balance AS
SELECT nomenclature_id,warehouse_id,cell_id,batch_id,
  coalesce(sum(case when kind in ('receipt','return','transfer_in') then quantity
    when kind in ('expense','write_off','transfer_out') then -quantity else 0 end),0) as on_hand,
  coalesce(sum(case when kind='reserve' then quantity when kind='unreserve' then -quantity else 0 end),0) as reserved
FROM stock_move GROUP BY nomenclature_id,warehouse_id,cell_id,batch_id;
--> statement-breakpoint
-- Защищает также массовые правки, ручную смену ячейки и старые кнопки АРМ.
CREATE FUNCTION check_pending_zone_task() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM zone_task WHERE line_id=OLD.id AND done_at IS NULL) THEN
    RAISE EXCEPTION 'transfer_pending' USING ERRCODE='PZ001';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER line_pending_zone_task BEFORE UPDATE ON line FOR EACH ROW
WHEN ((OLD.process_id,OLD.process_step,OLD.nomenclature_id,OLD.quantity,OLD.warehouse_id,
       OLD.cell_id,OLD.zone_id,OLD.batch_id,OLD.deleted,OLD.status)
  IS DISTINCT FROM
      (NEW.process_id,NEW.process_step,NEW.nomenclature_id,NEW.quantity,NEW.warehouse_id,
       NEW.cell_id,NEW.zone_id,NEW.batch_id,NEW.deleted,NEW.status))
EXECUTE FUNCTION check_pending_zone_task();
