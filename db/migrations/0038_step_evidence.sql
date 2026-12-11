CREATE TABLE step_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL REFERENCES line(id),
  process_id text NOT NULL,
  process_step integer NOT NULL,
  document_title text NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reference text,
  filename text,
  contents bytea,
  CHECK ((reference IS NOT NULL AND contents IS NULL AND filename IS NULL)
      OR (reference IS NULL AND contents IS NOT NULL AND filename IS NOT NULL))
);
