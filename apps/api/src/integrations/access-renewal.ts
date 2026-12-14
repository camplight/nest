import type { ProductDb } from "@nest/db";

/** How long a member's agent app access lasts after creation or their latest visit. */
export const APP_ACCESS_TTL_MS = 30 * 86_400_000;
/** Renewal only writes when it moves the expiry forward by at least this much. */
const RENEW_MIN_GAIN_MS = 3_600_000;

/**
 * Extends the member's still-live app access to now + 30 days. Expired and revoked
 * rows (including auto-failed ones) are never revived. Returns the rows extended.
 */
export function renewAppAccess(
  db: Pick<ProductDb["db"], "prepare">,
  ownerId: string,
  now: number,
): number {
  return db
    .prepare(
      "UPDATE product_connection_tokens SET expires_at=? WHERE owner_id=? AND revoked_at IS NULL AND expires_at>? AND expires_at<?",
    )
    .run(
      now + APP_ACCESS_TTL_MS,
      ownerId,
      now,
      now + APP_ACCESS_TTL_MS - RENEW_MIN_GAIN_MS,
    ).changes;
}
