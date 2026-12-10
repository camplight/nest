-- Workspace sharing, the canvases each person opened (Recent) and canvas access requests.
-- A workspace canvas keeps visibility='shared' (its members stay) and sets workspace_role; reads report 'workspace'.
ALTER TABLE product_canvases ADD COLUMN workspace_role TEXT CHECK (workspace_role IN ('view','edit'));
CREATE TABLE product_canvas_opens (
  human_id TEXT NOT NULL,
  canvas_id TEXT NOT NULL REFERENCES product_canvases(id) ON DELETE CASCADE,
  opened_at INTEGER NOT NULL,
  PRIMARY KEY (human_id, canvas_id)
);
CREATE INDEX product_canvas_opens_canvas ON product_canvas_opens(canvas_id);
CREATE TABLE product_canvas_access_requests (
  id TEXT PRIMARY KEY,
  canvas_id TEXT NOT NULL REFERENCES product_canvases(id) ON DELETE CASCADE,
  human_id TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('view','edit')),
  note TEXT NOT NULL DEFAULT '',
  channel_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','declined')),
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT,
  seen_at INTEGER
);
CREATE UNIQUE INDEX product_canvas_access_requests_pending ON product_canvas_access_requests(canvas_id, human_id) WHERE status='pending';
CREATE INDEX product_canvas_access_requests_human ON product_canvas_access_requests(human_id, created_at);
