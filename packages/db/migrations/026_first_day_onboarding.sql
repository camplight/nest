ALTER TABLE product_personal_agents ADD COLUMN color TEXT;
CREATE TABLE product_onboarding (
  owner_id TEXT PRIMARY KEY,
  step TEXT NOT NULL CHECK (step IN ('personalise','connect','first-look','done')),
  finished_at INTEGER,
  updated_at INTEGER NOT NULL
);
INSERT INTO product_settings(key,value_json)
  VALUES ('onboarding.launchedAt', CAST(CAST(strftime('%s','now') AS INTEGER) * 1000 AS TEXT))
  ON CONFLICT(key) DO NOTHING;
