-- Each first look runs in its own hidden working chat, so looks for different apps run in parallel. The chat's id is
-- stored per look and cleared once that look is done and its chat deleted. A row whose request_id is '' has its chat
-- but no request posted yet. product_onboarding.look_channel_id (the single shared working chat) is no longer used.
ALTER TABLE product_onboarding_looks ADD COLUMN channel_id TEXT;
