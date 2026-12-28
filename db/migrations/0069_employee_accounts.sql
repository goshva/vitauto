ALTER TABLE app_user
  ADD COLUMN employee_id uuid UNIQUE REFERENCES employee(id),
  ADD COLUMN last_login_at timestamptz,
  ADD COLUMN session_version integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE UNIQUE INDEX app_user_login_unique ON app_user(lower(login));
--> statement-breakpoint
CREATE INDEX audit_actor_history ON audit_log(user_id,at DESC);
--> statement-breakpoint
CREATE FUNCTION fixed_staff_role() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role IS DISTINCT FROM NEW.role THEN
    RAISE EXCEPTION 'Создайте нового сотрудника для другой роли' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER employee_fixed_role BEFORE UPDATE OF role ON employee
  FOR EACH ROW EXECUTE FUNCTION fixed_staff_role();
--> statement-breakpoint
CREATE TRIGGER account_fixed_role BEFORE UPDATE OF role ON app_user
  FOR EACH ROW EXECUTE FUNCTION fixed_staff_role();

