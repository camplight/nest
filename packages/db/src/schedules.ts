// Webhook and app-event triggers, and the queue of engine events left booked by the retired product schedules.
import type Database from 'better-sqlite3';
import { APP_EVENT_DEDUPE_MS, MAX_TRIGGERS_PER_CHAT, type SchedulePausedReason, type Trigger } from '../../schemas/src/schedules';
import { CanvasConflictError, CanvasLimitError } from './canvases';

/** A new webhook trigger: the token's sha256 (hex) and its last 4 characters only, never the token. */
export type NewTriggerRecord = {
  id: string; channelId: string; agent: string; prompt: string; label: string;
  config?: Record<string, unknown> | null;
  tokenHash: string; tokenHint: string; createdBy: string; now: number;
};
/** A new app-event trigger: the Composio instance made for it and the creator's connected account it runs on. */
export type NewAppTriggerRecord = {
  id: string; channelId: string; agent: string; prompt: string; label: string;
  app: string; triggerSlug: string; config: Record<string, unknown>;
  composioTriggerId: string; connectedAccountId: string; createdBy: string; now: number;
};
/** An app trigger with its Composio ids, which stay on the server (a Trigger never carries them). */
export type AppTriggerRecord = Trigger & { kind: 'app'; composioTriggerId: string; connectedAccountId: string };
type TriggerRow = {
  id: string; channel_id: string; agent_name: string; prompt: string; label: string; token_hash: string; token_hint: string;
  on_flag: number; created_by: string; version: number; last_at: number | null; created_at: number; rotated_at: number;
  paused_reason: SchedulePausedReason; updated_at: number;
  kind: 'webhook' | 'app'; app_slug: string | null; trigger_slug: string | null; composio_trigger_id: string | null;
  connected_account_id: string | null; trigger_config_json: string | null;
};
const toTrigger = (r: TriggerRow): Trigger => ({
  id: r.id, channelId: r.channel_id, agent: r.agent_name, prompt: r.prompt, label: r.label,
  kind: r.kind, app: r.app_slug, triggerSlug: r.trigger_slug,
  config: r.trigger_config_json === null ? null : JSON.parse(r.trigger_config_json) as Record<string, unknown>,
  on: r.on_flag === 1, pausedReason: r.paused_reason, tokenHint: r.token_hint, lastAt: r.last_at, createdBy: r.created_by,
  createdAt: r.created_at, rotatedAt: r.rotated_at, updatedAt: r.updated_at || r.created_at, version: r.version,
});
const toAppTrigger = (r: TriggerRow): AppTriggerRecord | null => r.kind === 'app' && r.composio_trigger_id && r.connected_account_id
  ? { ...toTrigger(r), kind: 'app', composioTriggerId: r.composio_trigger_id, connectedAccountId: r.connected_account_id }
  : null;
export function createScheduleStore(db: Database.Database, clock: () => number = Date.now) {
  function audit(verb: string, actor: string, payload: Record<string, string | number | boolean | null>) {
    db.prepare('INSERT INTO product_audit(type,actor_id,payload_json,created_at) VALUES (?,?,?,?)').run(`audit.flows.${verb}`, actor, JSON.stringify(payload), clock());
  }
  // Events booked by the retired product schedules, still to be deleted from the engine (migration 021).
  const pendingCancels = (): string[] => (db.prepare('SELECT event_id FROM product_schedule_cancels ORDER BY event_id').all() as { event_id: string }[]).map(r => r.event_id);
  const cancelled = (eventId: string): void => { db.prepare('DELETE FROM product_schedule_cancels WHERE event_id=?').run(eventId); };

  // Webhook triggers ------------------------------------------------------------------------------------------------------

  const rawTrigger = (id: string) => db.prepare('SELECT * FROM product_triggers WHERE id=?').get(id) as TriggerRow | undefined;
  const trigger = (id: string): Trigger | null => { const r = rawTrigger(id); return r ? toTrigger(r) : null; };

  /** Throws CanvasLimitError when the chat already has 5 triggers (webhooks and app events together). */
  function checkTriggerLimit(channelId: string): void {
    const n = (db.prepare('SELECT COUNT(*) n FROM product_triggers WHERE channel_id=?').get(channelId) as { n: number }).n;
    if (n >= MAX_TRIGGERS_PER_CHAT) throw new CanvasLimitError(`A chat can have at most ${MAX_TRIGGERS_PER_CHAT} webhooks`);
  }

  /**
   * A new trigger holding only the token's hash and hint. A retry by the same creator with the same settings is a
   * rotation (the first answer, and its URL, may never have arrived): it returns the trigger with `rotated: true`.
   * The same id with other settings is a conflict.
   */
  function createTrigger(input: NewTriggerRecord): { trigger: Trigger; rotated: boolean } {
    return db.transaction(() => {
      const configJson = input.config == null ? null : JSON.stringify(input.config);
      const same = rawTrigger(input.id);
      if (same) {
        const t = toTrigger(same);
        const sameConfig = same.trigger_config_json === configJson;
        if (t.channelId !== input.channelId || t.agent !== input.agent || t.prompt !== input.prompt || t.label !== input.label || t.createdBy !== input.createdBy || !sameConfig) {
          throw new CanvasConflictError(null);
        }
        return { trigger: rotateTrigger(input.id, input.tokenHash, input.tokenHint, input.now, input.createdBy)!, rotated: true };
      }
      checkTriggerLimit(input.channelId);
      db.prepare('INSERT INTO product_triggers(id,channel_id,agent_name,prompt,label,token_hash,token_hint,on_flag,created_by,version,last_at,created_at,rotated_at,paused_reason,updated_at,trigger_config_json) VALUES (?,?,?,?,?,?,?,1,?,0,NULL,?,?,NULL,?,?)')
        .run(input.id, input.channelId, input.agent, input.prompt, input.label, input.tokenHash, input.tokenHint, input.createdBy, input.now, input.now, input.now, configJson);
      audit('trigger-created', input.createdBy, { triggerId: input.id, channelId: input.channelId });
      return { trigger: trigger(input.id)!, rotated: false };
    })();
  }

  /**
   * A new app-event trigger for the Composio instance already made for it. Throws CanvasLimitError without room in the
   * chat, and CanvasConflictError when the id or the Composio instance is taken (the route answers a retry itself).
   */
  function createAppTrigger(input: NewAppTriggerRecord): Trigger {
    return db.transaction(() => {
      if (rawTrigger(input.id) || db.prepare('SELECT 1 FROM product_triggers WHERE composio_trigger_id=?').get(input.composioTriggerId)) {
        throw new CanvasConflictError(null);
      }
      checkTriggerLimit(input.channelId);
      db.prepare(`INSERT INTO product_triggers(id,channel_id,agent_name,prompt,label,token_hash,token_hint,on_flag,created_by,version,last_at,created_at,rotated_at,paused_reason,updated_at,
          kind,app_slug,trigger_slug,composio_trigger_id,connected_account_id,trigger_config_json) VALUES (?,?,?,?,?,?,'',1,?,0,NULL,?,?,NULL,?,'app',?,?,?,?,?)`)
        .run(input.id, input.channelId, input.agent, input.prompt, input.label, `app:${input.id}`, input.createdBy, input.now, input.now, input.now,
          input.app, input.triggerSlug, input.composioTriggerId, input.connectedAccountId, JSON.stringify(input.config));
      audit('trigger-created', input.createdBy, { triggerId: input.id, channelId: input.channelId, kind: 'app' });
      return trigger(input.id)!;
    })();
  }
  /** An app trigger with its Composio ids; null for none or a webhook. */
  const appTrigger = (id: string): AppTriggerRecord | null => { const r = rawTrigger(id); return r ? toAppTrigger(r) : null; };
  /** The app trigger made for this Composio instance, on or off; null for none. */
  const triggerByComposioId = (composioTriggerId: string): AppTriggerRecord | null => {
    const r = db.prepare("SELECT * FROM product_triggers WHERE kind='app' AND composio_trigger_id=?").get(composioTriggerId) as TriggerRow | undefined;
    return r ? toAppTrigger(r) : null;
  };
  /** Whether this Composio event was already delivered (within the last 7 days). */
  const seenAppEvent = (eventId: string): boolean => Boolean(db.prepare('SELECT 1 FROM product_app_trigger_events WHERE event_id=?').get(eventId));
  /**
   * Records a delivered event and the trigger's last run in one write, pruning events over 7 days old. False when the
   * event was already recorded (a redelivery raced this one; the engine's idempotency key kept it to one message).
   */
  function markAppEvent(triggerId: string, eventId: string, at: number): boolean {
    return db.transaction(() => {
      db.prepare('DELETE FROM product_app_trigger_events WHERE received_at<?').run(at - APP_EVENT_DEDUPE_MS);
      const inserted = db.prepare('INSERT OR IGNORE INTO product_app_trigger_events(event_id,received_at) VALUES (?,?)').run(eventId, at).changes > 0;
      if (inserted) touchTrigger(triggerId, at);
      return inserted;
    })();
  }

  /** The trigger whose token hashes to `tokenHash`, on or off; null for none. */
  const triggerByHash = (tokenHash: string): Trigger | null => {
    const r = db.prepare('SELECT * FROM product_triggers WHERE token_hash=?').get(tokenHash) as TriggerRow | undefined;
    return r ? toTrigger(r) : null;
  };
  function triggersIn(channelIds: string[]): Trigger[] {
    if (!channelIds.length) return [];
    return (db.prepare(`SELECT * FROM product_triggers WHERE channel_id IN (${channelIds.map(() => '?').join(',')}) ORDER BY created_at, id`).all(...channelIds) as TriggerRow[]).map(toTrigger);
  }
  /** The creator's triggers that Nest paused (a reason is set), oldest change first. */
  const pausedTriggersFor = (createdBy: string): Trigger[] =>
    (db.prepare('SELECT * FROM product_triggers WHERE created_by=? AND on_flag=0 AND paused_reason IS NOT NULL ORDER BY updated_at, id').all(createdBy) as TriggerRow[]).map(toTrigger);

  /** A new token hash and hint; the old hash stops matching in the same write. Null when the trigger is gone. */
  function rotateTrigger(id: string, tokenHash: string, tokenHint: string, now: number, actor: string): Trigger | null {
    const changed = db.prepare('UPDATE product_triggers SET token_hash=?,token_hint=?,rotated_at=?,updated_at=? WHERE id=?').run(tokenHash, tokenHint, now, now, id).changes;
    if (!changed) return null;
    audit('trigger-rotated', actor, { triggerId: id });
    return trigger(id);
  }

  /** Settings, or on/off, by version. Turning on clears the paused reason. Throws CanvasConflictError on a stale version. */
  function patchTrigger(id: string, patch: { prompt?: string; agent?: string; label?: string; on?: boolean; config?: Record<string, unknown> | null }, version: number, actor: string): Trigger {
    return db.transaction(() => {
      const before = rawTrigger(id);
      if (!before || before.version !== version) throw new CanvasConflictError(null);
      const on = patch.on ?? before.on_flag === 1;
      const nextConfig = patch.config === undefined ? before.trigger_config_json : patch.config === null ? null : JSON.stringify(patch.config);
      db.prepare('UPDATE product_triggers SET prompt=?,agent_name=?,label=?,on_flag=?,paused_reason=?,trigger_config_json=?,updated_at=?,version=version+1 WHERE id=? AND version=?')
        .run(patch.prompt ?? before.prompt, patch.agent ?? before.agent_name, patch.label ?? before.label, on ? 1 : 0, on ? null : before.paused_reason, nextConfig, clock(), id, version);
      audit('trigger-updated', actor, { triggerId: id, on });
      return trigger(id)!;
    })();
  }

  /** Nest pauses a trigger it cannot run: the creator lost post access, the agent left, or the chat is gone. */
  function pauseTrigger(id: string, reason: Exclude<SchedulePausedReason, null>, actor: string): boolean {
    const changed = db.prepare('UPDATE product_triggers SET on_flag=0,paused_reason=?,updated_at=?,version=version+1 WHERE id=? AND on_flag=1').run(reason, clock(), id).changes;
    if (changed) audit('trigger-paused', actor, { triggerId: id, reason });
    return changed > 0;
  }

  /** A call posted at `at`. */
  const touchTrigger = (id: string, at: number): void => { db.prepare('UPDATE product_triggers SET last_at=? WHERE id=?').run(at, id); };

  function removeTrigger(id: string, actor: string): boolean {
    const changed = db.prepare('DELETE FROM product_triggers WHERE id=?').run(id).changes;
    if (changed) audit('trigger-removed', actor, { triggerId: id });
    return changed > 0;
  }

  return {
    pendingCancels, cancelled,
    trigger, checkTriggerLimit, createTrigger, triggerByHash, createAppTrigger, appTrigger, triggerByComposioId, seenAppEvent, markAppEvent, triggersIn, pausedTriggersFor, rotateTrigger, patchTrigger, pauseTrigger, touchTrigger, removeTrigger,
  };
}
export type ScheduleStore = ReturnType<typeof createScheduleStore>;
