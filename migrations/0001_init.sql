CREATE TABLE IF NOT EXISTS recipes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recipe_ingredients (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  quantity TEXT,
  unit TEXT,
  role TEXT NOT NULL CHECK (role IN ('main', 'supporting')),
  sort_order INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS recipe_steps (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  step_number INTEGER NOT NULL,
  instruction TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS step_tweaks (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL REFERENCES recipe_steps(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL DEFAULT 'Me',
  note TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ingredients_role_norm
  ON recipe_ingredients(role, normalized_name);

CREATE INDEX IF NOT EXISTS idx_steps_recipe_order
  ON recipe_steps(recipe_id, step_number);

CREATE INDEX IF NOT EXISTS idx_tweaks_step
  ON step_tweaks(step_id);
