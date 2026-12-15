import type { ProductDb, CanvasStore } from "@nest/db";
import type { Human, OrgOpsClient, ServiceClient } from "@nest/orgops-client";
import { firstLookRequest, type OnboardingApp } from "@nest/schemas";

/** The part of a personal agent row the looks need. */
export type LookSetup = { id: string; name: string; owner_id: string };
type EngineChannel = {
  id: string;
  ownerHumanId: string;
  visibility: string;
  archivedAt?: number;
  metadata?: { nestFirstLook?: string };
};
type EngineMessage = { id: string };

/**
 * One hidden private "First look" chat per member, in which each connected app is asked for once.
 * The request is posted as the member, so the agent answers exactly as it would to a typed message.
 */
export function createOnboardingLooks({
  db,
  orgops,
  now = Date.now,
}: {
  db: ProductDb["db"];
  orgops: OrgOpsClient;
  service?: ServiceClient;
  canvases?: CanvasStore;
  canvasEnabled: boolean;
  now?: () => number;
}) {
  const stored = (owner: string, app: string) =>
    db
      .prepare("SELECT request_id,created_at FROM product_onboarding_looks WHERE owner_id=? AND app=?")
      .get(owner, app) as { request_id: string; created_at: number } | undefined;

  // Looks for different apps can arrive together; one in-flight lookup per member keeps one chat.
  const pending = new Map<string, Promise<string>>();
  function workingChat(human: Human, setup: LookSetup, headers: Headers): Promise<string> {
    const running = pending.get(human.id);
    if (running) return running;
    const started = ensureWorkingChat(human, setup, headers).finally(() => pending.delete(human.id));
    pending.set(human.id, started);
    return started;
  }
  // A lost create response is recovered by the marker, the way the main chat is found.
  async function ensureWorkingChat(human: Human, setup: LookSetup, headers: Headers): Promise<string> {
    const find = async () =>
      (await orgops.humanJson<EngineChannel[]>("/api/channels?includeArchived=1", headers)).find(
        (ch) =>
          ch.metadata?.nestFirstLook === setup.id &&
          ch.ownerHumanId === human.id &&
          ch.visibility === "PRIVATE" &&
          !ch.archivedAt,
      );
    let found = await find();
    if (!found) {
      // A lost response may still have committed the create; the marker lookup below decides.
      await orgops.humanRequest("/api/channels", headers, "POST", {
        name: "First look",
        description: `A first look at your apps with ${setup.name}`,
        visibility: "PRIVATE",
        metadata: { nestFirstLook: setup.id },
      }).catch(() => undefined);
      found = await find();
      if (!found) throw Error("First look chat create failed");
    }
    await orgops.humanJson(`/api/channels/${found.id}/subscribe`, headers, {
      subscriberType: "AGENT",
      subscriberId: setup.name,
    });
    db.prepare(
      "INSERT INTO product_onboarding(owner_id,step,updated_at,look_channel_id) VALUES(?,'connect',?,?) ON CONFLICT(owner_id) DO UPDATE SET look_channel_id=excluded.look_channel_id",
    ).run(human.id, now(), found.id);
    return found.id;
  }

  async function request(
    human: Human,
    setup: LookSetup,
    app: OnboardingApp,
    headers: Headers,
  ): Promise<{ channelId: string; requestId: string }> {
    const channelId = await workingChat(human, setup, headers);
    const existing = stored(human.id, app.id);
    if (existing) return { channelId, requestId: existing.request_id };
    // The key makes a retry after a lost response return the same event instead of asking twice.
    const event = await orgops.humanJson<EngineMessage>("/api/events", headers, {
      type: "message.created",
      source: `human:${human.username}`,
      channelId,
      idempotencyKey: `nest:first-look:${setup.id}:${app.id}`,
      payload: { targetAgentName: setup.name, text: firstLookRequest(app) },
    });
    if (!event?.id) throw Error("First look request was not accepted");
    db.prepare(
      "INSERT OR IGNORE INTO product_onboarding_looks(owner_id,app,request_id,created_at) VALUES(?,?,?,?)",
    ).run(human.id, app.id, event.id, now());
    return { channelId, requestId: stored(human.id, app.id)!.request_id };
  }

  return { request };
}
export type OnboardingLooks = ReturnType<typeof createOnboardingLooks>;
