-- Set only when an automatic app-access attempt (first grant save) failed and
-- revoked its own token. Such rows stay as evidence but do not count as the
-- owner having managed access, so a later grant save retries.
ALTER TABLE product_connection_tokens ADD COLUMN auto_failed_at INTEGER;
