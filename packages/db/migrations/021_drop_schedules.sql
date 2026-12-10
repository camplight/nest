-- Canvas schedules now live on the engine's recurring schedules; the product tables are dropped.
-- A run booked before the upgrade is an engine event posted by Switchyard: queue its id so the flows tick deletes it.
CREATE TABLE product_schedule_cancels (event_id TEXT PRIMARY KEY);
INSERT OR IGNORE INTO product_schedule_cancels SELECT next_event_id FROM product_schedules WHERE next_event_id IS NOT NULL;
DROP TABLE product_schedule_runs;
DROP TABLE product_schedules;
