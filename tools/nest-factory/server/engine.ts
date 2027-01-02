import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {isDeepStrictEqual} from 'node:util';
import {createOrgOpsClient} from '@nest/orgops-client';
import {factoryClient} from './client';
import {canvasChat, type CanvasRequest} from './canvas';
import {
  type Project,
  managedAgents,
  assignedAgent,
  workflowAgent,
  continuation,
  invalid,
  recurring,
  sender,
  type Command,
  type Factory,
  type Receipt,
  type Role,
} from './protocol';

type EngineOptions = {
  origin: string;
  token: string;
  runnerId: string;
  workspaces: string;
  factory: Factory;
  project: Project;
  canvas?: CanvasRequest;
};

/** All workflow state belongs to the project. Only event delivery, recurring timers and actors belong to OrgOps. */
export async function connectEngine({origin, token, runnerId, workspaces, factory, project, canvas}: EngineOptions) {
  const {service, ensureAgent, schedules, syncSchedules} = factoryClient(createOrgOpsClient(origin), token);
  const names = managedAgents(project);
  const rooms = new Map<string, string>();
  for (const agent of names) {
    // Additional workers have a private chat, but do not add a role or card to the board.
    const role = project.roles.find((role) => role.agent === agent) ?? {id: 'agent:' + agent, agent};
    const room = canvas ? await canvasChat(canvas, project, role, 'worker') : undefined;
    const channelId = await ensureAgent(agent, runnerId, join(workspaces, agent), room);
    rooms.set(agent, channelId);
  }
  function channel(name: string) {
    const room = rooms.get(name);
    if (!room) throw invalid('Unknown managed agent');
    return room;
  }

  // Pending tasks live in the project's journal. After a restart, publishing the same
  // version reuses the event. The receiving agent claims that version atomically.
  let sent = new Set<string>();
  let error: string | undefined;
  let revision: string | undefined;
  let syncing: Promise<void> | undefined;
  async function reconcile() {
    try {
      const current = factory.getState();
      if (project.agents && factory.continueRun) {
        const pending = new Set<string>();
        for (const run of current.runs) {
          if (run.status !== 'running' || !run.pendingAgent) continue;
          const event = continuation(run.pendingAgent, channel(run.pendingAgent), run);
          if (!sent.has(event.idempotencyKey)) await service.post(event);
          pending.add(event.idempotencyKey);
        }
        sent = pending;
      }
      if (!error && revision === current.revision) return;
      const desired = new Map<string, ReturnType<typeof recurring>>();
      for (const flow of current.definition.workflows) {
        if (!flow.schedule || !project.roles.find((r) => r.id === flow.kind)?.schedule) continue;
        const name = workflowAgent(project, flow.kind, flow.assignee);
        desired.set(flow.id, recurring(flow.id, flow.schedule, current.revision, channel(name), name));
      }
      await syncSchedules(rooms, desired);
      revision = current.revision;
      error = undefined;
    } catch {
      error = 'Schedule sync pending. Check the workflow file and local OrgOps connection.';
    }
  }
  async function sync() {
    // Reconcile edits saved in the UI and direct worktree edits, one writer at a time.
    if (syncing) await syncing;
    syncing ??= reconcile().finally(() => {
      syncing = undefined;
    });
    await syncing;
  }
  await sync();
  async function status() {
    try {
      const [runners, timers, ...registered] = await Promise.all([
        service.runners(),
        schedules(rooms),
        ...names.map((name) => service.agent(name)),
      ]);
      const active = registered.filter(
        (agent) =>
          agent &&
          agent.assignedRunnerId === runnerId &&
          agent.desiredState === 'RUNNING' &&
          'runtimeState' in agent &&
          agent.runtimeState === 'RUNNING'
      );
      const online = runners.some((r) => r.id === runnerId && r.online) && active.length === names.length;
      const byFlow = timers.map((row) => ({
        workflow: row.workflow,
        nextFireAt: !error && row.status === 'ACTIVE' ? row.nextFireAt : null,
        ...(row.lastError ? {error: 'Check the schedule settings.'} : {}),
      }));
      const times = byFlow.flatMap((row) => (row.nextFireAt === null ? [] : [row.nextFireAt]));
      return {
        online,
        agents: active.map((agent) => agent!.name),
        schedules: byFlow,
        nextFireAt: times.length ? Math.min(...times) : null,
        error:
          error || (byFlow.some((s) => s.error) ? 'OrgOps reported a schedule error. Review its settings.' : undefined),
      };
    } catch {
      return {online: false, agents: [], schedules: [], nextFireAt: null, error: 'Local OrgOps API is offline.'};
    }
  }
  // The worker records ownership before any long-running work. Rejected commands have
  // no run, so check recent receipts from the assigned agent without resending the job.
  async function receipt(role: Role, requestId: string, assigned?: string): Promise<Receipt> {
    const run = factory
      .getState()
      .runs.find(
        (r) => (r.kind ?? r.workflow) === role && (r.requestId === requestId || r.requestIds?.includes(requestId))
      );
    if (run) return {runId: run.id};
    const fallback = workflowAgent(project, role);
    const candidates = assigned ? [assigned] : (project.agents ?? [fallback]);
    await Promise.all(
      candidates.map(async (name) => {
        const channelId = channel(name),
          source = 'agent:' + name;
        const replies = await service.events({channelId, type: 'message.created', source, order: 'desc', limit: '50'});
        for (const reply of replies) {
          if (reply.channelId !== channelId || reply.source !== source || reply.type !== 'message.created') continue;
          let body;
          try {
            body = JSON.parse(String(reply.payload.text));
          } catch {
            continue;
          }
          if (!Array.isArray(body?.receipts)) continue;
          for (const result of body.receipts) {
            if (
              result?.requestId === requestId &&
              (result.role ? result.role === role : name === fallback) &&
              typeof result.error === 'string' &&
              Number.isInteger(result.status)
            )
              throw invalid(result.error, result.status);
          }
        }
      })
    );
    return {pending: true};
  }
  async function queue(role: Role, command: Command) {
    if (!(await status()).online) throw invalid('Local OrgOps runner is offline.', 503);
    const {requestId} = command.input,
      name = assignedAgent(project, factory.getState(), role, command),
      channelId = channel(name);
    const event = await service.post({
      type: 'message.created',
      source: sender,
      channelId,
      idempotencyKey: 'factory:' + requestId,
      payload: {text: command.action + ' ' + role, targetAgentNames: [name], factoryRole: role, factory: command},
    });
    if (event.channelId !== channelId || !isDeepStrictEqual(event.payload.factory, command))
      throw invalid('Request ID already in use', 409);
    for (let attempt = 0; attempt < 30; attempt++) {
      const result = await receipt(role, requestId, name);
      if ('runId' in result) return {requestId, ...result};
      await sleep(200);
    }
    return {requestId, queued: true};
  }
  return {sync, status, queue, receipt, channel: (role: Role) => channel(workflowAgent(project, role))};
}
