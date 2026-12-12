CREATE TABLE demo_line_examples (
  line_id uuid PRIMARY KEY REFERENCES line(id) ON DELETE CASCADE,
  examples jsonb NOT NULL CHECK (jsonb_typeof(examples) = 'object')
);
