-- ФТ: автомобиль строки (карточка строки).
-- Связь line.car_id -> car.id (nullable). Авто-поля строки (brand/model/aggregate/plate/chassis/vin/engine)
-- читаются из car_attribute по car_id строки с fallback на shipment_doc_id.car_id (0006/0042/0046/0053).
ALTER TABLE "line" ADD COLUMN IF NOT EXISTS "car_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "line" ADD CONSTRAINT "line_car_fk"
    FOREIGN KEY ("car_id") REFERENCES "car"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
COMMENT ON COLUMN "line"."car_id" IS 'Автомобиль строки (карточка): ссылка на ТС из справочника автопарка; NULL — строка без машины';
