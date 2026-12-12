import { Hono, type MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { bodyLimit } from 'hono/body-limit';
import type { ProductDb } from '@nest/db';
import type { Human, OrgOpsClient } from '@nest/orgops-client';
import { StarChatSchema } from '@nest/schemas';

type Channel = {id: string};
type Env = {Variables: {human: Human; channels: Channel[]}};

/** Per-person chat preferences (star, last visit) and the service agent's display name. */
export function registerChatPreferenceRoutes(app: Hono, {store, orgops}: {store: ProductDb; orgops: OrgOpsClient}) {
  const routes = new Hono<Env>();
  routes.onError((error, c) => {
    if (error instanceof HTTPException) return c.json({error: error.message}, error.status);
    console.error('Chat preference request failed:', error.name);
    return c.json({error: 'The engine is unavailable. Refresh and retry.'}, 502);
  });
  const authenticate: MiddlewareHandler<Env> = async (c, next) => {
    const human = await orgops.currentHuman(c.req.raw.headers);
    if (!human) return c.json({error: 'Unauthorized'}, 401);
    if (human.mustChangePassword) return c.json({error: 'Complete password setup first'}, 403);
    c.set('human', human);
    // Archived chats are included so a starred chat keeps its star after archiving.
    c.set('channels', await orgops.humanJson<Channel[]>('/api/channels?includeArchived=1', c.req.raw.headers));
    c.header('Cache-Control', 'no-store');
    await next();
  };
  routes.use('/api/chat-preferences/*', bodyLimit({maxSize: 4_000, onError: c => c.json({error: 'Request too large'}, 413)}));
  routes.use('/api/chat-preferences/*', authenticate);
  routes.use('/api/service-agent', async (c, next) => {
    const human = await orgops.currentHuman(c.req.raw.headers);
    if (!human) return c.json({error: 'Unauthorized'}, 401);
    if (human.mustChangePassword) return c.json({error: 'Complete password setup first'}, 403);
    c.header('Cache-Control', 'no-store');
    await next();
  });
  function visible(channels: Channel[], id: string) {
    if (!channels.some(channel => channel.id === id)) throw new HTTPException(404, {message: 'Chat not found'});
  }
  function parse<T>(schema: {safeParse(value: unknown): {success: true; data: T} | {success: false; error: {issues: {message: string}[]}}}, value: unknown): T {
    const result = schema.safeParse(value);
    if (!result.success) throw new HTTPException(400, {message: result.error.issues.map(i => i.message).join('; ')});
    return result.data;
  }
  routes.get('/api/chat-preferences', c => c.json(store.chatPreferences.list(c.get('human').id, c.get('channels').map(channel => channel.id))));
  routes.put('/api/chat-preferences/:channelId/star', async c => {
    const channelId = c.req.param('channelId');
    visible(c.get('channels'), channelId);
    const body = parse(StarChatSchema, await c.req.json().catch(() => null));
    return c.json(store.chatPreferences.setStarred(c.get('human').id, channelId, body.starred));
  });
  routes.post('/api/chat-preferences/:channelId/visit', c => {
    const channelId = c.req.param('channelId');
    visible(c.get('channels'), channelId);
    store.chatPreferences.recordVisit(c.get('human').id, channelId);
    return c.body(null, 204);
  });
  // Registered whether or not canvas is enabled: the name is only a label for the stopped service agent.
  routes.get('/api/service-agent', c => {
    const row = store.db.prepare('SELECT value_json FROM product_settings WHERE key=?').get('switchyard.agent') as {value_json: string} | undefined;
    let name: string | null = null;
    try {
      const value = row ? JSON.parse(row.value_json) as {name?: unknown} : null;
      if (typeof value?.name === 'string' && value.name) name = value.name;
    } catch { /* an unreadable setting is the same as an unset one */ }
    return c.json({name});
  });
  app.route('/', routes);
}
