// Canvas access: where a chat lives (locate), who of some people cannot open a canvas (reach), and requests to open
// one. Registered on the canvas routes, so their sign-in, chat list and error handling apply.
import type { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { z } from 'zod';
import type { ProductDb } from '@nest/db';
import type { Human, OrgOpsClient } from '@nest/orgops-client';
import { AccessDecisionSchema, AccessRequestInputSchema, ReachSchema } from '@nest/schemas';
import { isChatMember } from './canvas-context';
import type { Channel } from './canvases';
import type { CanvasChatAccess } from './canvas-chat-access';

export const ACCESS_REQUESTS_PER_HOUR = 10;
const HOUR = 3_600_000;

type Env = { Variables: { human: Human; channels: Channel[] } };
type Deps = {
  store: ProductDb; orgops: OrgOpsClient;
  parse<T>(schema: z.ZodType<T>, value: unknown): T;
  body(c: { req: { json(): Promise<unknown> } }): Promise<unknown>;
  /** A saved change to a canvas: live viewers refresh. */
  changed(canvasId: string): void;
  chatAccess?: CanvasChatAccess;
  now?: () => number;
};

export function addCanvasAccessRoutes(routes: Hono<Env>, { store, orgops, parse, body, changed, chatAccess, now = Date.now }: Deps) {
  const canvases = store.canvases;
  const access = store.canvasAccess;
  const notFound = () => new HTTPException(404, { message: 'Not found' });
  // Requests per requester in the last hour (in memory: a restart forgets them, which only loosens the cap).
  const recent = new Map<string, number[]>();
  function allow(humanId: string) {
    const since = now() - HOUR;
    const times = (recent.get(humanId) ?? []).filter(t => t > since);
    if (times.length >= ACCESS_REQUESTS_PER_HOUR) { recent.set(humanId, times); return false; }
    recent.set(humanId, [...times, now()]);
    return true;
  }

  // Literal paths first, so they are never read as canvas ids.
  routes.get('/api/canvases/access-requests', c => c.json(access.list(c.get('human').id)));
  routes.post('/api/canvases/access-requests/:requestId/decide', async c => {
    const { decision } = parse(AccessDecisionSchema, await body(c));
    const decided = access.decide(c.req.param('requestId'), decision, c.get('human').id);
    if (decision !== 'decline') {
      await chatAccess?.join(decided.canvasId, [decided.humanId], c.req.raw.headers);
      changed(decided.canvasId);
    }
    return c.json(decided);
  });
  routes.post('/api/canvases/access-requests/:requestId/seen', c => {
    access.seen(c.req.param('requestId'), c.get('human').id);
    return c.body(null, 204);
  });
  routes.get('/api/canvases/placed', c => {
    const human = c.get('human');
    const chats = new Map(c.get('channels').map(ch => [ch.id, ch]));
    return c.json({ channelIds: access.placed(human.id, id => { const ch = chats.get(id); return Boolean(ch && isChatMember(ch, human)); }) });
  });
  routes.get('/api/canvases/locate/:channelId', c => {
    const human = c.get('human');
    const channel = c.get('channels').find(ch => ch.id === c.req.param('channelId'));
    if (!channel) throw notFound();
    return c.json(access.locate(channel.id, human.id, isChatMember(channel, human)));
  });

  routes.post('/api/canvases/:id/reach', async c => {
    const canvas = canvases.get(c.req.param('id'), c.get('human').id);
    if (!canvas) throw notFound();
    const { humanIds } = parse(ReachSchema, await body(c));
    return c.json({ humanIds: [...new Set(humanIds)].filter(id => !canvases.get(canvas.id, id)) });
  });
  // A request needs a reason the canvas owner can see: the person is in a chat on the canvas. Anything else is a 404,
  // so requests never reveal whether a canvas exists.
  routes.post('/api/canvases/:id/access-requests', async c => {
    const caller = c.get('human');
    const canvasId = c.req.param('id');
    const input = parse(AccessRequestInputSchema, await body(c));
    const targetId = input.humanId ?? caller.id;
    let target: Human = caller;
    if (targetId !== caller.id) {
      const role = canvases.get(canvasId, caller.id)?.role;
      if (role !== 'owner' && role !== 'edit') throw notFound();
      const person = (await orgops.humanJson<{ id: string; username: string }[]>('/api/humans', c.req.raw.headers)).find(h => h.id === targetId);
      if (!person) throw notFound();
      target = { ...caller, id: person.id, username: person.username };
    }
    if (canvases.get(canvasId, targetId)) throw notFound();
    const channel = c.get('channels').find(ch => ch.id === input.channelId);
    if (!channel || !canvases.cards(canvasId).some(card => card.channelId === channel.id) || !isChatMember(channel, target)) throw notFound();
    if (!allow(caller.id)) return c.json({ error: 'Too many requests. Try again later.' }, 429);
    const created = access.request({ canvasId, humanId: targetId, requestedBy: caller.id, role: input.role, note: input.note ?? '', channelId: channel.id });
    return c.json(created, 201);
  });
}
