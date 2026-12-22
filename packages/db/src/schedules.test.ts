import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { CanvasConflictError, CanvasLimitError, openProductDb } from './index';

let dir: string;
let store: ReturnType<typeof openProductDb>;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nest-schedules-')); store = openProductDb(join(dir, 'product.sqlite')); });
afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });

describe('021_drop_schedules', () => {
  it('drops the schedule tables, queues booked event ids for cancelling and keeps the triggers', () => {
    const path = join(dir, 'upgrade.sqlite');
    const old = new Database(path);
    old.exec('CREATE TABLE product_migrations (name TEXT PRIMARY KEY)');
    const names = readdirSync(fileURLToPath(new URL('../migrations', import.meta.url))).filter(n => /^0(0|1|2[01])/.test(n) && !n.startsWith('021')).sort();
    // Same order as openProductDb: main's 011/012 and the canvas's share number prefixes, so apply by the list it runs.
    const order = ['001_projects', '002_project_chats', '003_community', '004_personal_agents', '005_integrations', '006_mentions', '007_agent_requests', '008_project_collaboration', '009_connection_projects', '010_project_naming', '011_project_access_requests', '012_project_preferences', '011_canvases', '012_canvas_context', '013_agent_pins', '014_links_forks', '015_schedules', '016_triggers', '017_context_compaction', '018_context_web_links', '019_app_triggers', '020_connection_token_auto_failed'];
    expect(order.every(n => names.includes(`${n}.sql`))).toBe(true);
    old.pragma('foreign_keys = ON');
    for (const n of order) { old.exec(readFileSync(new URL(`../migrations/${n}.sql`, import.meta.url), 'utf8')); old.prepare('INSERT INTO product_migrations VALUES (?)').run(n); }
    const sched = old.prepare('INSERT INTO product_schedules(id,channel_id,agent_name,prompt,rule_json,timezone,created_by,next_at,next_event_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
    sched.run('s1', 'c1', 'Pip', 'Recap', '{"kind":"daily","time":"09:00"}', 'UTC', 'u', 5000, 'e1', 1, 1);
    sched.run('s2', 'c1', 'Pip', 'Recap', '{"kind":"daily","time":"09:00"}', 'UTC', 'u', null, null, 1, 1);
    old.prepare("INSERT INTO product_schedule_runs(id,schedule_id,due_at,kind,status,created_at) VALUES ('r1','s1',5000,'scheduled','booked',1)").run();
    old.prepare('INSERT INTO product_triggers(id,channel_id,agent_name,prompt,label,token_hash,token_hint,created_by,created_at,rotated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run('t1', 'c1', 'Pip', 'Triage', 'Sentry', 'h', 'abcd', 'u', 1, 1);
    old.close();
    const upgraded = openProductDb(path);
    try {
      const tables = (upgraded.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(r => r.name);
      expect(tables).not.toContain('product_schedules');
      expect(tables).not.toContain('product_schedule_runs');
      expect(upgraded.schedules.pendingCancels()).toEqual(['e1']);
      expect(upgraded.schedules.trigger('t1')).toMatchObject({ id: 't1', label: 'Sentry' });
      upgraded.schedules.cancelled('e1');
      upgraded.schedules.cancelled('e1');
      expect(upgraded.schedules.pendingCancels()).toEqual([]);
    } finally { upgraded.close(); }
  });
});

describe('webhook trigger store', () => {
  const hook = (channelId: string, extra: Record<string, unknown> = {}) => store.schedules.createTrigger({
    id: randomUUID(), channelId, agent: 'Pip', prompt: 'Triage it', label: 'Sentry', tokenHash: randomUUID(), tokenHint: 'abcd',
    createdBy: 'u', now: 1000, ...extra,
  });
  it('applies 016_triggers: a paused reason and the creator index', () => {
    const names = (store.db.prepare('SELECT name FROM product_migrations').all() as { name: string }[]).map(r => r.name);
    // Later migrations (017_context_compaction, …) follow it; only that it is applied matters here.
    expect(names).toContain('016_triggers');
    const columns = (store.db.prepare('PRAGMA table_info(product_triggers)').all() as { name: string }[]).map(c => c.name);
    expect(columns).toEqual(expect.arrayContaining(['paused_reason', 'updated_at', 'token_hash', 'token_hint']));
    expect(columns).not.toContain('token');
  });
  it('creates by hash, finds by hash only, and caps a chat at 5', () => {
    const { trigger: t, rotated } = hook('c1', { tokenHash: 'h1' });
    expect(rotated).toBe(false);
    expect(t).toMatchObject({ channelId: 'c1', agent: 'Pip', label: 'Sentry', on: true, pausedReason: null, tokenHint: 'abcd', lastAt: null, version: 0 });
    expect(store.schedules.triggerByHash('h1')?.id).toBe(t.id);
    expect(store.schedules.triggerByHash('h2')).toBeNull();
    for (let i = 0; i < 4; i++) hook('c1');
    expect(() => hook('c1')).toThrow(CanvasLimitError);
    expect(store.schedules.triggersIn(['c1']).length).toBe(5);
  });
  it('a retry with the same settings rotates; other settings conflict', () => {
    const { trigger: t } = hook('c1', { tokenHash: 'h1' });
    const again = store.schedules.createTrigger({ id: t.id, channelId: 'c1', agent: 'Pip', prompt: 'Triage it', label: 'Sentry', tokenHash: 'h2', tokenHint: 'wxyz', createdBy: 'u', now: 2000 });
    expect(again).toMatchObject({ rotated: true, trigger: { id: t.id, tokenHint: 'wxyz', rotatedAt: 2000 } });
    expect(store.schedules.triggerByHash('h1')).toBeNull();
    expect(() => store.schedules.createTrigger({ id: t.id, channelId: 'c1', agent: 'Pom', prompt: 'Triage it', label: 'Sentry', tokenHash: 'h3', tokenHint: 'x', createdBy: 'u', now: 3 })).toThrow(CanvasConflictError);
  });
  it('rotates, patches by version, pauses with a reason, resumes and removes', () => {
    const { trigger: t } = hook('c1', { tokenHash: 'h1' });
    expect(store.schedules.rotateTrigger(t.id, 'h2', 'wxyz', 5000, 'u')).toMatchObject({ tokenHint: 'wxyz', rotatedAt: 5000, version: 0 });
    expect(store.schedules.triggerByHash('h1')).toBeNull();
    expect(store.schedules.triggerByHash('h2')?.id).toBe(t.id);
    expect(store.schedules.patchTrigger(t.id, { label: 'GitHub' }, 0, 'u')).toMatchObject({ label: 'GitHub', version: 1 });
    expect(() => store.schedules.patchTrigger(t.id, { on: false }, 0, 'u')).toThrow(CanvasConflictError);
    expect(store.schedules.pausedTriggersFor('u')).toEqual([]);
    expect(store.schedules.pauseTrigger(t.id, 'access', 'system')).toBe(true);
    expect(store.schedules.pauseTrigger(t.id, 'access', 'system')).toBe(false);
    expect(store.schedules.pausedTriggersFor('u')).toEqual([expect.objectContaining({ id: t.id, on: false, pausedReason: 'access', version: 2 })]);
    expect(store.schedules.patchTrigger(t.id, { on: true }, 2, 'u')).toMatchObject({ on: true, pausedReason: null });
    store.schedules.touchTrigger(t.id, 7000);
    expect(store.schedules.trigger(t.id)?.lastAt).toBe(7000);
    expect(store.schedules.removeTrigger(t.id, 'u')).toBe(true);
    expect(store.schedules.trigger(t.id)).toBeNull();
    const audit = (store.db.prepare("SELECT payload_json FROM product_audit WHERE type LIKE 'audit.flows.trigger-%'").all() as { payload_json: string }[]).map(r => r.payload_json).join();
    expect(audit).not.toMatch(/h1|h2|wxyz/);
  });
});

describe('app-event trigger store', () => {
  const DAY = 86_400_000;
  const appTrigger = (channelId: string, extra: Record<string, unknown> = {}) => store.schedules.createAppTrigger({
    id: randomUUID(), channelId, agent: 'Pip', prompt: 'Summarise the commit', label: 'GitHub', app: 'github',
    triggerSlug: 'GITHUB_COMMIT_EVENT', config: { owner: 'acme', repo: 'web' }, composioTriggerId: `ti_${randomUUID()}`,
    connectedAccountId: 'ca_private', createdBy: 'u', now: 1000, ...extra,
  });
  it('applies 019_app_triggers: the kind and Composio columns, and the event table', () => {
    const names = (store.db.prepare('SELECT name FROM product_migrations').all() as { name: string }[]).map(r => r.name);
    expect(names).toContain('019_app_triggers');
    const columns = (store.db.prepare('PRAGMA table_info(product_triggers)').all() as { name: string }[]).map(c => c.name);
    expect(columns).toEqual(expect.arrayContaining(['kind', 'app_slug', 'trigger_slug', 'composio_trigger_id', 'connected_account_id', 'trigger_config_json']));
    expect(store.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='product_app_trigger_events'").get()).toBeTruthy();
    // A webhook made the old way is a webhook.
    const { trigger } = store.schedules.createTrigger({ id: randomUUID(), channelId: 'c1', agent: 'Pip', prompt: 'x', label: 'y', tokenHash: 'h1', tokenHint: 'abcd', createdBy: 'u', now: 1 });
    expect(trigger).toMatchObject({ kind: 'webhook', app: null, triggerSlug: null, config: null });
  });
  it('keeps the Composio ids out of the trigger, finds it by its Composio id only, and shares the per-chat cap', () => {
    const t = appTrigger('c1', { composioTriggerId: 'ti_1' });
    expect(t).toMatchObject({ kind: 'app', app: 'github', triggerSlug: 'GITHUB_COMMIT_EVENT', config: { owner: 'acme', repo: 'web' }, on: true, tokenHint: '', lastAt: null, version: 0 });
    expect(JSON.stringify(t)).not.toMatch(/ti_1|ca_private/);
    expect(store.schedules.appTrigger(t.id)).toMatchObject({ id: t.id, composioTriggerId: 'ti_1', connectedAccountId: 'ca_private' });
    expect(store.schedules.triggerByComposioId('ti_1')).toMatchObject({ id: t.id, composioTriggerId: 'ti_1' });
    expect(store.schedules.triggerByComposioId('ti_2')).toBeNull();
    // No token hash a webhook call can produce (64 hex characters) finds it.
    const row = store.db.prepare('SELECT token_hash FROM product_triggers WHERE id=?').get(t.id) as { token_hash: string };
    expect(row.token_hash).not.toMatch(/^[0-9a-f]{64}$/);
    // One Composio instance belongs to one Nest trigger.
    expect(() => appTrigger('c2', { composioTriggerId: 'ti_1' })).toThrow(CanvasConflictError);
    store.schedules.createTrigger({ id: randomUUID(), channelId: 'c1', agent: 'Pip', prompt: 'x', label: 'y', tokenHash: 'h1', tokenHint: 'abcd', createdBy: 'u', now: 1 });
    for (let i = 0; i < 3; i++) appTrigger('c1');
    expect(() => appTrigger('c1')).toThrow(CanvasLimitError);
  });
  it('marks an event with the delivery in one write, once, and forgets it after 7 days', () => {
    const t = appTrigger('c1');
    expect(store.schedules.seenAppEvent('evt_1')).toBe(false);
    expect(store.schedules.markAppEvent(t.id, 'evt_1', 5_000)).toBe(true);
    expect(store.schedules.seenAppEvent('evt_1')).toBe(true);
    expect(store.schedules.trigger(t.id)?.lastAt).toBe(5_000);
    expect(store.schedules.markAppEvent(t.id, 'evt_1', 6_000)).toBe(false);
    expect(store.schedules.trigger(t.id)?.lastAt).toBe(5_000);
    // A later delivery prunes events older than 7 days.
    expect(store.schedules.markAppEvent(t.id, 'evt_2', 5_000 + 7 * DAY + 1)).toBe(true);
    expect(store.schedules.seenAppEvent('evt_1')).toBe(false);
    expect(store.schedules.seenAppEvent('evt_2')).toBe(true);
  });
  it('stores, updates and clears optional config on webhook triggers', () => {
    const id = randomUUID();
    const config = { signature: { scheme: 'trello-hmac-sha1', secretKey: 'TRELLO_API_SECRET' }, deliveryIdPath: 'action.id' };
    const { trigger, rotated } = store.schedules.createTrigger({
      id, channelId: 'c1', agent: 'Pip', prompt: 'x', label: 'Trello', config,
      tokenHash: 'h1', tokenHint: 'abcd', createdBy: 'u', now: 1,
    });
    expect(rotated).toBe(false);
    expect(trigger.config).toEqual(config);
    // Retrying the same create with identical config rotates; differing config conflicts.
    expect(store.schedules.createTrigger({
      id, channelId: 'c1', agent: 'Pip', prompt: 'x', label: 'Trello', config,
      tokenHash: 'h2', tokenHint: 'efgh', createdBy: 'u', now: 2,
    }).rotated).toBe(true);
    expect(() => store.schedules.createTrigger({
      id, channelId: 'c1', agent: 'Pip', prompt: 'x', label: 'Trello', config: null,
      tokenHash: 'h3', tokenHint: 'ijkl', createdBy: 'u', now: 3,
    })).toThrow(CanvasConflictError);
    // Patching config updates or clears it; omitting leaves it intact.
    const nextCfg = { deliveryIdPath: 'event.id' };
    const patched = store.schedules.patchTrigger(id, { config: nextCfg }, 0, 'u');
    expect(patched.config).toEqual(nextCfg);
    const untouched = store.schedules.patchTrigger(id, { label: 'Trello 2' }, 1, 'u');
    expect(untouched.config).toEqual(nextCfg);
    const cleared = store.schedules.patchTrigger(id, { config: null }, 2, 'u');
    expect(cleared.config).toBeNull();
  });
});
