import {randomUUID} from 'node:crypto';
import {Hono} from 'hono';
import {bodyLimit} from 'hono/body-limit';
import {scheduleError} from '../schedules';
import {demoPath, allowedArtifact} from './artifacts';
import {readMedia} from './media';
import {canvasTools, panelPath, type Canvas} from './canvas';
import {
  invalid,
  clientError,
  parseAction,
  receiptParams,
  roleFor,
  type Command,
  type ProjectModule,
  type Factory,
  type Role,
  type Receipt,
} from './protocol';

type Engine = {
  status(): Promise<{online: boolean; agents: string[]; nextFireAt: number | null; error?: string}>;
  sync(): Promise<void>;
  queue(role: Role, command: Command): Promise<{requestId: string; runId?: string; queued?: boolean}>;
  receipt(role: Role, requestId: string): Promise<Receipt>;
};
type Options = Pick<ProjectModule, 'project' | 'present' | 'validateDispatch'> & {
  port: number;
  repo: string;
  asset: (path: string) => Promise<Response>;
  factory: Factory;
  engine: Engine;
  canvas?: Canvas;
};

/** Dedicated local product entry. Deliberately never forwards unrecognized routes to OrgOps. */
export function createFactoryApp({
  port,
  repo,
  factory,
  engine,
  present,
  project,
  validateDispatch,
  asset,
  canvas,
}: Options) {
  const app = new Hono();
  app.onError((error, c) => {
    const failure = clientError(error);
    return c.json({error: failure.error}, failure.status);
  });
  app.use('*', async (c, next) => {
    await next();
    const url = new URL(c.req.url);
    const panel = canvas?.cards.some(card => panelPath(card) === url.pathname + url.search);
    c.header('Cache-Control', 'no-store');
    c.header(
      'Content-Security-Policy',
      `default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors '${panel ? 'self' : 'none'}'; base-uri 'none'; img-src 'self' data:; font-src 'self' data:`
    );
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
  });
  app.use('*', async (c, next) => {
    const host = c.req.header('host'),
      site = c.req.header('sec-fetch-site');
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return c.json({error: 'Invalid local host'}, 403);
    if (c.req.path.startsWith('/api/')) {
      if (site && site !== 'same-origin' && site !== 'none') return c.json({error: 'Same-origin requests only'}, 403);
      if (c.req.method !== 'GET') {
        if (c.req.header('origin') !== 'http://' + host) return c.json({error: 'Missing or incorrect Origin'}, 403);
        const nativeDelete =
          canvas && c.req.method === 'DELETE' && /^\/api\/(?:canvases|flows)\//.test(c.req.path) && !c.req.raw.body;
        const nativeVisit =
          canvas &&
          c.req.method === 'POST' &&
          /^\/api\/(?:chat-preferences\/[\w-]+\/visit|mentions\/[\w-]+\/read)$/.test(c.req.path) &&
          !c.req.raw.body;
        if (!nativeDelete && !nativeVisit && c.req.header('content-type')?.split(';')[0].trim() !== 'application/json')
          return c.json({error: 'Expected JSON'}, 415);
      }
    }
    await next();
  });
  // The graph can occupy 1 MiB. Allow room for the JSON envelope and revision on these two routes only.
  const limit = (maxSize: number) => bodyLimit({maxSize, onError: c => c.json({error: 'Request too large'}, 413)});
  const limitDraft = limit(1024 * 1024 + 4096);
  const state = async () => ({...present(factory.getState()), repo, engine: await engine.status()});
  app.get('/api/factory/state', async c => c.json(await state()));
  app.get('/api/factory/media/:id/:name', c => {
    const origin = c.req.header('origin');
    if (origin!==undefined && origin!=='http://'+c.req.header('host')) return c.body(null,403);
    const {id,name} = c.req.param();
    return readMedia(factory,present,c.req.raw,id,name) ?? c.notFound();
  });
  app.get('/api/factory/receipts/:requestId/:role', async c => {
    const params = receiptParams.safeParse(c.req.param());
    if (!params.success || !project.roles.some(role => role.id === params.data.role))
      throw invalid('Invalid receipt request');
    return c.json(await engine.receipt(params.data.role, params.data.requestId));
  });
  app.post('/api/factory/validate', limitDraft, async c => {
    const draft = await c.req.json().catch(() => null);
    if (!draft?.definition) throw invalid('Expected a workflow definition');
    factory.validateDefinition(draft.definition);
    const {dispatch} = present({...factory.getState(), definition: draft.definition});
    return c.json({valid: true, dispatch});
  });
  app.post('/api/factory/definition', limitDraft, async c => {
    const draft = await c.req.json().catch(() => null);
    if (!draft?.definition || typeof draft.revision !== 'string')
      throw invalid('Expected a workflow definition and revision');
    factory.validateDefinition(draft.definition);
    const current = factory.getState();
    if (draft.revision !== current.revision) throw invalid('Definition changed. Reload before saving.', 409);
    const {dispatch} = present({...current, definition: draft.definition});
    const saved = {definition: current.definition, dispatch: present(current).dispatch};
    const error = scheduleError(saved, draft.definition, dispatch);
    if (error) throw invalid(error);
    factory.saveDefinition({definition: draft.definition, revision: draft.revision});
    await engine.sync();
    return c.json(await state());
  });
  for (const action of ['dispatch', 'approve', 'cancel', 'resume'] as const) {
    app.post('/api/factory/' + action, limit(65536), async c => {
      const data = parseAction(action, await c.req.json().catch(() => null));
      const snapshot = factory.getState();
      const requestId = data.requestId ?? randomUUID();
      const input =
        'workflow' in data ? {...data, revision: data.revision ?? snapshot.revision, requestId} : {...data, requestId};
      const role = roleFor({project, validateDispatch}, snapshot, {action, input});
      if (action === 'dispatch' && 'reportId' in input) {
        const report = present(snapshot).reports?.find(r => r.id === input.reportId);
        if (report?.dispatchable === false) throw invalid('This report is read-only.');
      }
      // An active job cannot pick up another event until it finishes. Cancel directly
      // through the repository's atomic transition so its abort signal can fire.
      if (action === 'cancel') {
        const cancelled = await factory.cancel(input);
        return c.json({...(await state()), requestId, runId: cancelled.id});
      }
      const result = await engine.queue(role, {action, input});
      return result.queued ? c.json({...result, role}, 202) : c.json({...(await state()), ...result});
    });
  }
  if (canvas)
    app.get('/api/canvas-tools/:id', c => {
      if (c.req.param('id') !== canvas.id) return c.notFound();
      const current = factory.getState();
      return c.json(canvasTools(canvas, current, present(current).reports));
    });
  else app.get('/', c => c.redirect(demoPath, 302));
  app.get('/api/artifacts', () => asset('/api/artifacts'));
  app.get('/demo/*', c => (allowedArtifact(c.req.path) ? asset(c.req.path) : c.notFound()));
  return app;
}
