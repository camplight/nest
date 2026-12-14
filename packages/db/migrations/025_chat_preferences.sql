CREATE TABLE product_chat_preferences (
  human_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  starred INTEGER NOT NULL DEFAULT 0 CHECK (starred IN (0,1)),
  starred_at INTEGER,
  last_visited_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (human_id, channel_id)
);
-- product_project_preferences stays in place (no longer written) so a rollback remains possible.
INSERT OR IGNORE INTO product_chat_preferences(human_id, channel_id, starred, starred_at, last_visited_at)
  SELECT pp.human_id, p.channel_id, pp.starred, CASE WHEN pp.starred=1 THEN pp.last_activity_at END, pp.last_activity_at
  FROM product_project_preferences pp JOIN product_projects p ON p.id=pp.project_id;
