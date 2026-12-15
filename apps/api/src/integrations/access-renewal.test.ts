import { afterEach, describe, expect, it } from "vitest";
import { openProductDb } from "@nest/db";
import { APP_ACCESS_TTL_MS, renewAppAccess } from "./access-renewal";

const now = 1_800_000_000_000;
const DAY = 86_400_000;
const stores: ReturnType<typeof openProductDb>[] = [];
const fresh = () => {
  const store = openProductDb(":memory:");
  stores.push(store);
  return store.db;
};
afterEach(() => {
  while (stores.length) stores.pop()!.close();
});
const add = (
  db: ReturnType<typeof fresh>,
  id: string,
  owner: string,
  expires: number,
  revoked: number | null = null,
  autoFailed: number | null = null,
) =>
  db
    .prepare(
      "INSERT INTO product_connection_tokens(id,token_hash,agent_id,agent_name,owner_id,channel_id,expires_at,revoked_at,auto_failed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
    )
    .run(id, "h" + id, "agent", "Agent", owner, "", expires, revoked, autoFailed, now - DAY);
const expiry = (db: ReturnType<typeof fresh>, id: string) =>
  (db.prepare("SELECT expires_at FROM product_connection_tokens WHERE id=?").get(id) as { expires_at: number }).expires_at;

describe("renewAppAccess", () => {
  it("renews only the visiting member's access", () => {
    const db = fresh();
    add(db, "a", "A", now + 2 * DAY);
    add(db, "b", "B", now + 2 * DAY);
    expect(renewAppAccess(db, "A", now)).toBe(1);
    expect(expiry(db, "a")).toBe(now + APP_ACCESS_TTL_MS);
    expect(expiry(db, "b")).toBe(now + 2 * DAY);
  });
  it("does not revive expired or revoked access", () => {
    const db = fresh();
    add(db, "expired", "A", now - 1_000);
    add(db, "revoked", "A", now + 2 * DAY, now - 5_000);
    add(db, "failed", "A", now + 2 * DAY, now - 5_000, now - 5_000);
    const before = db.prepare("SELECT * FROM product_connection_tokens ORDER BY id").all();
    expect(renewAppAccess(db, "A", now)).toBe(0);
    expect(db.prepare("SELECT * FROM product_connection_tokens ORDER BY id").all()).toEqual(before);
  });
  it("skips the write when access was renewed within the hour", () => {
    const db = fresh();
    add(db, "a", "A", now + APP_ACCESS_TTL_MS - 1_000);
    expect(renewAppAccess(db, "A", now)).toBe(0);
    expect(expiry(db, "a")).toBe(now + APP_ACCESS_TTL_MS - 1_000);
  });
});
