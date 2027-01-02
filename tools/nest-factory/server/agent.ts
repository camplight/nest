// The only executable installed on the project’s local agents. Trigger text is never a prompt.
import {readFileSync} from 'node:fs';
import {createOrgOpsClient} from '@nest/orgops-client';
import {factoryClient} from './client';
import {runSummary} from './canvas';
import {loadProject} from './project';
import {assignedAgent, clientError, decodeTurn, invalid, managedAgents, roleFor, type Report} from './protocol';

const {
  ORGOPS_WRAPPED_MESSAGE_FILE: file,
  ORGOPS_WRAPPED_AGENT_NAME: name,
  ORGOPS_WRAPPED_CHANNEL_ID: channel,
  FACTORY_REPO: repo,
  FACTORY_CHANNEL: expected,
} = process.env;
if (!name || !channel || !repo || !file || channel !== expected) {
  process.exit(0);
}
// The harness can pass a person's single text-only message verbatim. It can look
// exactly like a JSON batch. Resolve the real trigger and each event at the engine.
const service = factoryClient(createOrgOpsClient(process.env.FACTORY_API!), process.env.ORGOPS_RUNNER_TOKEN!).service;
let batch;
try {
  batch = JSON.parse(readFileSync(file, 'utf8'));
} catch {
  process.exit(0);
}
if (
  batch?.type !== 'orgops.pending.events' ||
  !Array.isArray(batch.events) ||
  batch.events.at(-1)?.id !== process.env.ORGOPS_WRAPPED_TRIGGER_EVENT_ID
)
  process.exit(0);
const stored = [];
for (const item of batch.events) {
  if (typeof item?.id !== 'string' || !/^[a-zA-Z0-9-]{1,128}$/.test(item.id)) process.exit(0);
  const event = await service.event(item.id);
  if (!event || event.channelId !== channel || event.type !== item.type || event.source !== item.source)
    process.exit(0);
  stored.push(event);
}
const commands = decodeTurn(JSON.stringify({type: batch.type, events: stored}), name, channel);
if (!commands.length) process.exit(0);

// Never propagate Nest or OrgOps credentials to code workers.
for (const key of Object.keys(process.env)) if (/^(ORGOPS_|NEST_)/.test(key)) delete process.env[key];
const adapter = await loadProject(repo);
if (!managedAgents(adapter.project).includes(name)) process.exit(0);
const factory = adapter.project.agents ? adapter.createFactory({actor: name}) : adapter.createFactory();
const receipts = [];
const accepted = [];
try {
  for (const command of commands) {
    if (command.action === 'continueRun') {
      const {id, version} = command.input;
      const pending = factory.getState().runs.find((run) => run.id === id);
      if (
        !adapter.project.agents ||
        !factory.continueRun ||
        pending?.pendingAgent !== name ||
        pending.version !== version ||
        pending.status !== 'running'
      )
        continue;
      try {
        accepted.push(await factory.continueRun({id, version}));
      } catch (error) {
        // Cancellation or another delivery can win the version claim.
        if (clientError(error).status !== 409) process.exitCode = 1;
      }
      continue;
    }
    const {action, input, role} = command;
    const {requestId} = input;
    try {
      const snapshot = factory.getState();
      const kind = roleFor(adapter, snapshot, command);
      if ((role && role !== kind) || assignedAgent(adapter.project, snapshot, kind, command) !== name)
        throw invalid('Wrong agent for this workflow');
      const run = await factory[action](input);
      receipts.push({requestId, role, runId: run.id, status: run.status});
      accepted.push(run);
    } catch (error) {
      // A rejected command is a final receipt, never an invitation to retry.
      receipts.push({requestId, role, ...clientError(error)});
    }
  }
  if (process.env.FACTORY_CANVAS === '1' && accepted.length && receipts.every((r) => !('error' in r))) {
    // A view failure must never turn an accepted run into a rejected command.
    let reports: Report[] | undefined;
    try {
      reports = adapter.present(factory.getState()).reports;
    } catch {}
    console.log(accepted.map((run) => runSummary(run, reports)).join('\n\n'));
  } else console.log(JSON.stringify({receipts}));
} finally {
  factory.close();
}
