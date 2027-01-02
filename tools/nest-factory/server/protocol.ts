import {createHash} from 'node:crypto';
import type {EngineScheduleInput} from '@nest/orgops-client';
import {ruleToCron} from '@nest/schemas';
import {z} from 'zod';
import type {Dispatch} from '../schedules';
import type {MediaRun} from './media';

export type Role = string;
export type Schedule = {enabled: boolean; days: number[]; time: string; timezone: string; source: string};
export type ProjectRole = {
  id: string;
  agent: string;
  schedule?: Schedule;
  dispatch?: 'record' | 'source';
  canvas?: {title: string; action: string; output: string; outputAction: string; link: string};
};
export type Project = {
  id: string;
  title: string;
  roles: ProjectRole[];
  agents?: string[];
  reports?: {producer: string};
};
export type Report = {id: string; current: boolean; records: unknown[]; dispatchable?: boolean; attention?: number};
type Workflow = {id: string; kind: Role; assignee?: string; schedule?: Schedule};
export type Run = {
  id: string;
  workflow: string;
  kind?: Role;
  assignee?: string;
  pendingAgent?: string;
  source?: string;
  trigger?: string;
  input?: {id: string};
  version: string;
  requestId?: string;
  requestIds?: string[];
  status: string;
};
// The repository owns nodes, edges, execution and validation. Nest routes by role and assignee.
export type Snapshot = {
  definition: {schemaVersion: 2; workflows: Workflow[]};
  catalog: unknown;
  revision: string;
  runs: Run[];
};
export type Factory = {
  continueRun?(input: {id: string; version: string}): Promise<Run>;
  media?(id: string, name: string): Buffer;
  getState(): Snapshot;
  validateDefinition(definition: unknown): void;
  saveDefinition(input: unknown): Snapshot;
  dispatch(input: unknown): Promise<Run>;
  approve(input: unknown): Promise<Run>;
  resume(input: unknown): Promise<Run>;
  cancel(input: unknown): Promise<Run>;
  close(): void;
};
export type Routing = {
  project: Project;
  validateDispatch: (role: string, input: Record<string, unknown>) => void;
};
export type ProjectModule = Routing & {
  runnerEnv: string[];
  createFactory: (options?: {actor: string}) => Factory;
  present: (snapshot: Snapshot) => {dispatch: Dispatch; reports?: Report[]; runs?: MediaRun[]};
};
export const invalid = (message: string, status = 400) => Object.assign(new Error(message), {status});
export function clientError(error: unknown): {error: string; status: 400 | 404 | 409 | 503 | 500} {
  const status = (error as {status?: number})?.status;
  if (error instanceof Error && (status === 400 || status === 404 || status === 409 || status === 503)) {
    return {error: error.message, status};
  }
  return {error: 'Local factory operation failed', status: 500 as const};
}

const key = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
const workflow = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
const source = key;
const requestId = key.regex(/^(?!schedule:)/).optional();
export const receiptParams = z.object({requestId: requestId.unwrap(), role: workflow});
export type Receipt = {runId: string} | {pending: true};
const revision = key.optional();
// Projects validate their own dispatch fields. Only the scheduler can set a trigger.
const dispatch = z.object({workflow, requestId, revision, trigger: z.never().optional()}).passthrough();
const control = z.object({id: key, version: key, requestId}).strict();
const actionName = z.enum(['dispatch', 'approve', 'resume', 'cancel']);
export type Action = z.infer<typeof actionName>;
export function parseAction(name: Action, body: unknown) {
  const parsed = (name === 'dispatch' ? dispatch : control).safeParse(body);
  if (!parsed.success) throw invalid('Invalid factory request. Check the workflow and run version.');
  return parsed.data;
}
/** Both the HTTP gateway and each worker resolve the role independently. A later edit cannot reroute an existing run. */
export function roleFor(adapter: Routing, snapshot: Snapshot, {action, input}: WorkerCommand): Role {
  if (action === 'continueRun') throw invalid('Internal task requires a pending run');
  if (action === 'dispatch') {
    if (input.revision !== snapshot.revision)
      throw invalid('Definition changed. Reload the workflow and try again.', 409);
    const flow = snapshot.definition.workflows.find((flow) => flow.id === input.workflow);
    if (!flow) throw invalid('Unknown workflow', 404);
    const role = adapter.project.roles.find((r) => r.id === flow.kind);
    if (!role) throw invalid('Unknown workflow role');
    if (
      input.trigger === 'schedule' &&
      (!role.schedule || !flow.schedule?.enabled || flow.schedule.source !== input.source)
    )
      throw invalid('Schedule disabled or changed', 409);
    assignedAgent(adapter.project, snapshot, flow.kind, {action, input});
    adapter.validateDispatch(flow.kind, input);
    return flow.kind;
  }
  const run = snapshot.runs.find((r) => r.id === input.id);
  if (!run) throw invalid('Unknown run', 404);
  if (run.version !== input.version && !run.requestIds?.includes(input.requestId))
    throw invalid('This run has changed. Check its current state.', 409);
  const role = run.kind ?? run.workflow; // Legacy runs used the role itself as the workflow ID.
  if (!adapter.project.roles.some((r) => r.id === role)) throw invalid('Unknown run role');
  return role;
}

export const managedAgents = (project: Project) => project.agents ?? project.roles.map((role) => role.agent);

// A role determines input policy and Canvas placement. The assignee determines the queue.
export function workflowAgent(project: Project, kind: string, assignee?: unknown): string {
  const role = project.roles.find((r) => r.id === kind);
  if (!role) throw invalid('Unknown workflow role');
  if (assignee === undefined) return role.agent;
  if (typeof assignee !== 'string' || !project.agents?.includes(assignee)) throw invalid('Unknown workflow agent');
  return assignee;
}

export function assignedAgent(project: Project, snapshot: Snapshot, role: Role, {action, input}: Command) {
  if (action === 'dispatch') {
    const flow = snapshot.definition.workflows.find((w) => w.id === input.workflow);
    if (!flow || flow.kind !== role || snapshot.revision !== input.revision)
      throw invalid('Definition changed. Reload the workflow and try again.', 409);
    if (input.assignee !== undefined) {
      if (input.trigger === 'schedule') throw invalid('Schedules use the saved workflow agent');
      return workflowAgent(project, role, input.assignee);
    }
    return workflowAgent(project, role, flow.assignee);
  }
  const run = snapshot.runs.find((r) => r.id === input.id);
  if (!run || (run.kind ?? run.workflow) !== role) throw invalid('Unknown run', 404);
  return workflowAgent(project, role, run.assignee);
}

export function recurring(
  workflow: string,
  schedule: Schedule,
  revision: string,
  channelId: string,
  agent: string
): EngineScheduleInput {
  return {
    name: 'Local workflow · ' + workflow,
    channelId,
    targetAgentName: agent,
    text: 'Run workflow ' + workflow,
    cronExpression: ruleToCron({kind: 'weekly', time: schedule.time, days: schedule.days.map((day) => (day + 6) % 7)}),
    timezone: schedule.timezone,
    status: schedule.enabled ? 'ACTIVE' : 'PAUSED',
    misfirePolicy: 'FIRE_ONCE',
    payload: {factory: {workflow, source: schedule.source, revision}},
  };
}

export const sender = 'system:nest-factory';
const scheduled = z.object({
  type: z.literal('agent.scheduled.trigger'),
  source: z.literal('system:scheduler'),
  payload: z.object({
    targetAgentName: z.string(),
    scheduleId: key,
    scheduledFor: z.number().int().nonnegative(),
    factory: z.object({workflow, source, revision: key}).strict(),
  }),
});
const manual = z.object({
  type: z.literal('message.created'),
  source: z.literal(sender),
  payload: z.object({
    targetAgentNames: z.tuple([z.string()]),
    factory: z.object({action: actionName, input: z.record(z.unknown())}).strict(),
    factoryRole: workflow.optional(),
  }),
});

// Only the internal service publishes a continuation. A versioned receipt prevents duplicate execution.
const pending = z.object({id: key, version: key}).strict();
const delegated = z.object({
  type: z.literal('message.created'),
  source: z.literal(sender),
  payload: z.object({
    targetAgentNames: z.tuple([z.string()]),
    factory: z.object({action: z.literal('continueRun'), input: pending}).strict(),
  }),
});
export function continuation(agent: string, channelId: string, {id, version}: z.infer<typeof pending>) {
  const hash = createHash('sha256')
    .update(JSON.stringify([agent, channelId, id, version]))
    .digest('hex');
  return {
    type: 'message.created',
    source: sender,
    channelId,
    idempotencyKey: 'factory-task:' + hash,
    payload: {
      text: 'Continue run ' + id.slice(0, 8),
      targetAgentNames: [agent],
      factory: {action: 'continueRun', input: {id, version}},
    },
  };
}
export type Command = {action: Action; role?: Role; input: Record<string, unknown> & {requestId: string}};
type WorkerCommand = Command | {action: 'continueRun'; input: z.infer<typeof pending>};
/** Never interpret chat text. An OrgOps turn may batch several independent receipts. */
export function decodeTurn(text: string, agent: string, channel: string): WorkerCommand[] {
  let batch;
  try {
    batch = JSON.parse(text);
  } catch {
    return [];
  }
  if (batch?.type !== 'orgops.pending.events' || !Array.isArray(batch.events)) return [];
  const commands: WorkerCommand[] = [];
  for (const event of batch.events) {
    if (!channel || event?.channelId !== channel) continue;
    const due = scheduled.safeParse(event);
    if (due.success && agent === due.data.payload.targetAgentName) {
      const {factory, scheduleId, scheduledFor} = due.data.payload;
      const requestId = `schedule:${scheduleId}:${scheduledFor}`;
      if (event.idempotencyKey !== requestId) continue;
      commands.push({
        action: 'dispatch',
        input: {...factory, trigger: 'schedule', requestId},
      });
      continue;
    }
    const task = delegated.safeParse(event);
    if (task.success) {
      const {factory, targetAgentNames} = task.data.payload;
      if (
        targetAgentNames[0] === agent &&
        event.idempotencyKey === continuation(agent, channel, factory.input).idempotencyKey
      )
        commands.push(factory);
      continue;
    }
    const posted = manual.safeParse(event);
    if (!posted.success || posted.data.payload.targetAgentNames[0] !== agent) continue;
    const {action, input} = posted.data.payload.factory;
    const parsed = (action === 'dispatch' ? dispatch : control).safeParse(input);
    if (!parsed.success || !parsed.data.requestId || event.idempotencyKey !== 'factory:' + parsed.data.requestId)
      continue;
    const role = posted.data.payload.factoryRole;
    commands.push({action, ...(role && {role}), input: {...parsed.data, requestId: parsed.data.requestId}});
  }
  return commands;
}
