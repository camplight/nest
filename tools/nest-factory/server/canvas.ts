import {randomUUID} from 'node:crypto';
import {existsSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import type {Project, ProjectRole, Report, Run, Snapshot} from './protocol';
import {demoPath} from './artifacts';
import {automaticFailures,scheduledFailures} from '../schedules';

export type CanvasRequest = (path: string, init?: RequestInit) => Promise<Response>;
type Panel = 'source' | 'inbox' | 'record' | 'review';
type Card = {channelId: string; role: string; panel: Panel; label: string};
export type Canvas = {id: string; cards: Card[]};

async function json<T>(request: CanvasRequest, path: string, body?: unknown): Promise<T> {
  const response = await request(
    path,
    body === undefined
      ? undefined
      : {
          method: 'POST',
          headers: {'content-type': 'application/json'},
          body: JSON.stringify(body),
        }
  );
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('Could not provision local canvas at ' + path + ' (' + response.status + ').');
  }
  return response.json() as Promise<T>;
}

// Bind by a stable tag, never by display name. Both chats belong to the isolated local human.
export async function canvasChat(
  request: CanvasRequest,
  project: Project,
  role: ProjectRole,
  side: 'worker' | 'output'
) {
  const key = JSON.stringify([project.id, role.id, side]);
  const {id: owner} = await json<{id: string}>(request, '/api/auth/me');
  const channels = await json<
    {id: string; ownerHumanId?: string; visibility: string; metadata?: {factoryCard?: string}}[]
  >(request, '/api/channels');
  const owned = channels.find(
    c => c.visibility === 'PRIVATE' && c.ownerHumanId === owner && c.metadata?.factoryCard === key
  );
  if (owned) return owned.id;
  const name = side === 'worker' ? (role.canvas?.title ?? role.agent) : (role.canvas?.output ?? role.agent + ' review');
  const chat = await json<{id: string}>(request, '/api/channels', {
    name,
    visibility: 'PRIVATE',
    metadata: {factoryCard: key},
  });
  return chat.id;
}

type Setup = {
  request: CanvasRequest;
  engine: {channel: (role: string) => string};
  project: Project;
  directory: string;
};

// Only seed each pair once. Moving cards, renaming chats, pausing or deleting links is the user's choice.
export async function provisionCanvas({request, engine, project, directory}: Setup): Promise<Canvas> {
  const path = join(directory, 'canvas.json');
  const setup: {id: string; seeded: string[]} = existsSync(path)
    ? JSON.parse(readFileSync(path, 'utf8'))
    : {id: randomUUID(), seeded: []};
  const boards = await json<{id: string}[]>(request, '/api/canvases');
  function persist() {
    writeFileSync(path + '.tmp', JSON.stringify(setup), {mode: 0o600});
    renameSync(path + '.tmp', path);
  }
  if (!boards.some(b => b.id === setup.id)) {
    // Reserve the id before the request. The server may finish even if we lose its reply.
    setup.seeded = [];
    persist();
    await json(request, '/api/canvases', {
      id: setup.id,
      name: (project.title + ' · Software factory').slice(0, 120),
    });
  }
  const cards: Card[] = [];
  for (const role of project.roles) {
    const from = engine.channel(role.id);
    const to = await canvasChat(request, project, role, 'output');
    const record = role.dispatch === 'record',
      inbox = !!project.reports && (project.reports.producer === role.id || role.dispatch === 'source');
    cards.push(
      {
        channelId: from,
        role: role.id,
        panel: record ? 'record' : 'source',
        label: role.canvas?.action ?? (record ? 'Dispatch' : 'Run workflow'),
      },
      {
        channelId: to,
        role: role.id,
        panel: inbox ? 'inbox' : 'review',
        label: role.canvas?.outputAction ?? (inbox ? 'Review results' : 'Review runs'),
      }
    );
    const pair = from + ':' + to;
    if (setup.seeded.includes(pair)) continue;
    // Keep the original first two rows. Additional pairs share the same height on a laptop.
    const index = setup.seeded.length;
    const column = Math.floor(index / 2);
    const x = 70 + column * 1040;
    const y = 50 + (index % 2) * 280;
    await json(request, '/api/canvases/' + setup.id + '/cards', {
      cards: [
        {channelId: from, x, y, w: 384},
        {channelId: to, x: x + 574, y, w: 384},
      ],
    });
    // Real Switchyard handoffs supply context only. They never dispatch a job or approve a run.
    await json(request, '/api/flows/links', {
      id: randomUUID(),
      from,
      to,
      what: 'results',
      when: 'done',
      who: null,
      label: role.canvas?.link ?? 'Results',
    });
    setup.seeded.push(pair);
    persist();
  }
  return {id: setup.id, cards};
}

export const panelPath = ({role, panel}: Card) => demoPath + '?panel=' + panel + '&role=' + role;

function count(n: number, singular: string) {
  return n + ' ' + singular + (n === 1 ? '' : 's');
}
function attention(n: number) {
  return count(n, 'item') + (n === 1 ? ' needs' : ' need') + ' attention';
}

// Only a compact run identifier, status and aggregate counts can flow to chat. Evidence stays in the project.
export function runSummary(run: Pick<Run, 'id' | 'status'>, reports: Report[] = []) {
  const report = reports.find(r => r.id === run.id);
  const state = run.status === 'waiting' ? 'awaiting approval' : run.status;
  const summary = 'Run ' + run.id.slice(0, 8) + ' · ' + state;
  if (!report) return summary;
  if (report.attention) return summary + ' · ' + attention(report.attention);
  return summary + ' · ' + count(report.records.length, 'item') + (report.dispatchable === false ? '' : ' for review');
}

export function canvasTools(canvas: Canvas, snapshot: Snapshot, reports: Report[] = []) {
  return {
    canvasId: canvas.id,
    cards: canvas.cards.map(card => {
      const {channelId, panel, role} = card;
      const runs = snapshot.runs.filter(r => (r.kind ?? r.workflow) === role);
      const waiting = runs.filter(r => r.status === 'waiting');
      const active = runs.find(r => r.status === 'running');
      const latest = active ?? runs[0];
      const action = {label: card.label, path: panelPath(card)};
      if (panel === 'inbox') {
        const ids = new Set(runs.map(run => run.id));
        const current = reports.filter(r => r.current && ids.has(r.id));
        const urgent = current.reduce((n, r) => n + (r.attention ?? 0), 0);
        if (urgent) return {channelId, action, status: 'waiting', subtitle: attention(urgent)};
        const size = current.reduce((n, r) => n + r.records.length, 0);
        return {
          channelId,
          action,
          status: size ? 'ready' : 'idle',
          subtitle: current.length
            ? count(size, 'item') + ' in ' + count(current.length, 'current report')
            : 'Awaiting results',
        };
      }
      // Exactly one card per role points to the approval. A source with a results inbox
      // handles its own checkpoints, while roles with a review card use that instead.
      const handlesApproval =
        panel === 'review' || (panel === 'source' && canvas.cards.some(c => c.role === role && c.panel === 'inbox'));
      if (handlesApproval && waiting.length)
        return {channelId, action, status: 'waiting', subtitle: count(waiting.length, 'run') + ' awaiting approval'};
      if (handlesApproval) {
        const automatic = automaticFailures(runs);
        if (automatic.length)
          return {channelId, action, status:'waiting', subtitle: count(automatic.length, 'automatic run') + ' failed'};
        const failed = scheduledFailures(runs, snapshot.definition.workflows);
        if (failed.length)
          return {channelId, action, status:'waiting', subtitle: count(failed.length, 'scheduled run') + ' failed'};
      }
      if (panel === 'review')
        return {
          channelId,
          action,
          status: latest?.status ?? 'idle',
          subtitle: latest ? runSummary(latest) : 'No runs yet',
        };
      const status = active ? 'running' : 'ready';
      if (panel === 'source') {
        const flows = snapshot.definition.workflows.filter(w => w.kind === role);
        const scheduled = flows.filter(w => w.schedule?.enabled).length;
        return {
          channelId,
          action,
          status,
          subtitle: count(flows.length, 'workflow') + ' · ' + (scheduled ? scheduled + ' scheduled' : 'Manual only'),
        };
      }
      return {channelId, action, status, subtitle: active ? 'Run in progress' : 'Manual dispatch'};
    }),
  };
}
