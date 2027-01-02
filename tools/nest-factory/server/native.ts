import {serveStatic} from '@hono/node-server/serve-static';
import {bodyLimit} from 'hono/body-limit';
import type {Hono} from 'hono';
import type {Server} from 'node:http';
import {join} from 'node:path';
import {WebSocket, WebSocketServer} from 'ws';
import type {localSession} from './artifacts';

type Session = ReturnType<typeof localSession>;
export const systemAgent = 'CanvasSystem';

// Nest creates and manages its stopped Switchyard identity. A stopped SYSTEM
// agent supplies the creator role required for its private ownership.
export async function prepareFlows(request: Session['request'], directory: string, names: string[]) {
  const reserved = new Set([systemAgent.toLowerCase(), 'switchyard']);
  if (names.some(name => reserved.has(name.toLowerCase())))
    throw Error('CanvasSystem and Switchyard are reserved for Nest handoffs.');
  const agents = await request('/api/agents');
  if (!agents.ok) throw Error('Could not inspect local Nest agents.');
  const existing = ((await agents.json()) as {name: string; agentRole: string; desiredState: string}[]).find(
    a => a.name === systemAgent
  );
  if (existing) {
    if (existing.agentRole !== 'SYSTEM' || existing.desiredState !== 'STOPPED')
      throw Error('Local Canvas creator name conflict.');
  } else {
    const created = await request('/api/agents', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        name: systemAgent,
        agentRole: 'SYSTEM',
        modelId: 'local:none',
        workspacePath: join(directory, 'workspaces', systemAgent),
        desiredState: 'STOPPED',
      }),
    });
    await created.body?.cancel();
    if (!created.ok) throw Error('Could not set up the local Canvas creator.');
  }
  const status = await request('/api/flows/availability');
  if (!status.ok || !((await status.json()) as {enabled: boolean}).enabled)
    throw Error('Local Nest hand-offs are unavailable.');
}

// The signed-in shell loads these resources before displaying the board.
const shellReads = new Set([
  '/api/auth/me',
  '/api/branding',
  '/api/agents',
  '/api/humans',
  '/api/teams/me',
  '/api/channels',
  '/api/chat-preferences',
  '/api/service-agent',
  '/api/assistants',
  '/api/collaboration/agents',
  '/api/onboarding/summary',
  '/api/integrations/connections',
  '/api/models',
  '/api/mentions',
  '/api/event-types',
  '/api/project-access-requests',
]);

// Limit the browser to the workspace. All workflow commands use project routes.
function canvasAPI(method: string, path: string) {
  switch (method) {
    case 'GET':
      return shellReads.has(path) || /^\/api\/(?:events|projects|canvases|flows)(?:\/[\w-]+)*$/.test(path);
    case 'POST':
      return (
        /^\/api\/(projects|messages|chat-preferences\/[\w-]+\/visit|mentions\/[\w-]+\/read)$/.test(path) ||
        /^\/api\/flows\/(?:forks|links|links\/[\w-]+\/send|deliveries\/[\w-]+\/decision)$/.test(path) ||
        /^\/api\/canvases(?:\/hidden|\/[\w-]+\/(?:opened|areas|cards|cards\/[\w-]+\/(?:home|agents)))?$/.test(path)
      );
    case 'PUT':
      return (
        path === '/api/canvases/agent-pins' ||
        /^\/api\/chat-preferences\/[\w-]+\/star$/.test(path) ||
        /^\/api\/canvases\/[\w-]+\/(?:areas\/[\w-]+\/)?context$/.test(path)
      );
    case 'PATCH':
      if (/^\/api\/(?:projects|canvases)\/[\w-]+$/.test(path)) return true;
    // fall through
    case 'DELETE':
      return /^\/api\/(?:flows\/links|canvases\/[\w-]+\/(?:areas|cards))\/[\w-]+$/.test(path);
    default:
      return false;
  }
}

type Member = {subscriberType: string; subscriberId: string};
export function registerNative(
  app: Hono,
  root: string,
  canvasId: string,
  request: Session['request'],
  agents: string[]
) {
  const allowedMember = (m: Member) => m?.subscriberType !== 'AGENT' || agents.includes(m.subscriberId);
  app.get(
    '/',
    async (c, next) => {
      if (!c.req.query('view')) return c.redirect('/?view=canvas&canvas=' + encodeURIComponent(canvasId), 302);
      await next();
    },
    serveStatic({root, path: 'index.html'})
  );
  for (const dir of ['assets', 'brand', 'design', 'model-logos', 'integrations']) {
    app.get('/' + dir + '/*', serveStatic({root}));
  }
  app.all('/api/*', bodyLimit({maxSize: 1024 * 1024}), async c => {
    const {method} = c.req;
    const {pathname, search} = new URL(c.req.url);
    if (method !== 'GET' && /^\/api\/flows\/(?:schedules|triggers)(?:\/|$)/.test(pathname)) {
      return c.json(
        {
          error:
            'Open the workflow editor to run or schedule a workflow. Chat triggers are disabled in this local factory.',
        },
        403
      );
    }
    if (!canvasAPI(method, pathname)) return c.notFound();
    const body = c.req.raw.body ? await c.req.text() : undefined;
    if (method === 'POST' && (pathname === '/api/projects' || pathname.endsWith('/agents'))) {
      let data;
      try {
        data = JSON.parse(body || '{}');
      } catch {
        return c.json({error: 'Invalid JSON.'}, 400);
      }
      const permitted = pathname.endsWith('/agents')
        ? agents.includes(data?.agentName)
        : !data?.members || (Array.isArray(data.members) && data.members.every(allowedMember));
      if (!permitted) return c.json({error: 'Choose an agent from this project.'}, 403);
    }
    const res = await request(pathname + search, {
      method,
      ...(body && {body, headers: {'content-type': 'application/json'}}),
    });
    if (res.ok && pathname === '/api/agents') {
      const rows = (await res.json()) as {name: string; wrappedConfig?: unknown}[];
      return c.json(rows.filter(row => agents.includes(row.name)).map(({wrappedConfig, ...agent}) => agent));
    }
    if (res.ok && pathname === '/api/projects/members') {
      const data = (await res.json()) as {members: Member[]};
      return c.json({...data, members: data.members.filter(allowedMember)});
    }
    return new Response(res.body, {
      status: res.status,
      headers: {'content-type': res.headers.get('content-type') ?? 'application/json'},
    });
  });
}

export function isCanvasUpgrade(port: number, host?: string, origin?: string, path?: string) {
  return (
    (host === '127.0.0.1:' + port || host === 'localhost:' + port) &&
    origin === 'http://' + host &&
    !!path &&
    /^\/ws(?:\/canvases\/[\w-]+)?$/.test(path)
  );
}

// Open the upstream socket before upgrading the browser so its initial
// subscriptions reach Nest. Only send the local session to the private API.
export function connectSockets(server: Server, port: number, session: Session) {
  const sockets = new WebSocketServer({noServer: true, maxPayload: 1024 * 1024});
  server.on('upgrade', (req, socket, head) => {
    if (!isCanvasUpgrade(port, req.headers.host, req.headers.origin, req.url)) return socket.destroy();
    socket.on('error', () => socket.destroy());
    void session
      .cookie()
      .then(cookie => {
        if (socket.destroyed) return;
        const ws = new WebSocket(session.origin.replace('http:', 'ws:') + req.url, {
          headers: {cookie},
          origin: session.origin,
          handshakeTimeout: 10000,
        });
        socket.on('close', () => ws.terminate());
        ws.on('error', () => socket.destroy());
        ws.on('close', () => socket.destroy());
        ws.on('open', () =>
          sockets.handleUpgrade(req, socket, head, browser => {
            browser.on('message', (data, binary) => ws.send(data, {binary}));
            ws.on('message', (data, binary) => browser.send(data, {binary}));
            browser.on('error', () => ws.terminate());
          })
        );
      })
      .catch(() => socket.destroy());
  });
}
