-- Canvas access opens its chats: one row per person and chat on a canvas that Nest has handled. `added` is 1 when Nest
-- added them, 0 when they were already in. A row is never joined again, so someone who left a chat (or was taken out)
-- stays out; only added rows answer "remove them from the chats they joined through this canvas?".
CREATE TABLE product_canvas_chat_grants (
  canvas_id TEXT NOT NULL REFERENCES product_canvases(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  human_id TEXT NOT NULL,
  added INTEGER NOT NULL CHECK (added IN (0, 1)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (canvas_id, channel_id, human_id)
);
CREATE INDEX product_canvas_chat_grants_human ON product_canvas_chat_grants(human_id, channel_id);
