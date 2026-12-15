ALTER TABLE product_onboarding ADD COLUMN look_channel_id TEXT;
ALTER TABLE product_onboarding ADD COLUMN canvas_id TEXT;
CREATE TABLE product_onboarding_looks (
  owner_id TEXT NOT NULL, app TEXT NOT NULL, request_id TEXT NOT NULL,
  chat_channel_id TEXT, opener_posted_at INTEGER,
  created_at INTEGER NOT NULL,  -- the request time; patience, give-up and the 10-minute cleanup count from it
  PRIMARY KEY (owner_id, app)
);
