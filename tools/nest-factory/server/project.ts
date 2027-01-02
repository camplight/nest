import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {z} from 'zod';
import type {Project, ProjectModule} from './protocol';

const label = z.string().trim().min(1).max(60);
const agent = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/);
const descriptor = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  agents: z.array(agent).nonempty().optional(),
  roles: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
        agent,
        dispatch: z.enum(['record', 'source']).optional(),
        canvas: z
          .object({title: label, action: label, output: label, outputAction: label, link: label})
          .strict()
          .optional(),
      })
    )
    .nonempty(),
});
export function checkProject(adapter: Record<string, unknown>) {
  const valid = descriptor.safeParse(adapter.project);
  if (
    !valid.success ||
    !Array.isArray(adapter.runnerEnv) ||
    !['present', 'validateDispatch', 'createFactory'].every((k) => typeof adapter[k] === 'function')
  )
    throw Error('Expected a factory project with role definitions and a dispatch validator.');
  const {roles, agents} = valid.data;
  if (
    agents &&
    (new Set(agents.map((name) => name.toLowerCase())).size !== agents.length ||
      roles.some((role) => !agents.includes(role.agent)))
  )
    throw Error('Use distinct managed agents including every role default.');
  if (
    new Set(roles.map((role) => role.id)).size !== roles.length ||
    new Set(roles.map((role) => role.agent.toLowerCase())).size !== roles.length
  )
    throw Error('Each project role needs a unique ID and agent.');
}
const list = z.array(z.unknown());
const view = z.object({
  project: descriptor,
  revision: z.string(),
  runs: list,
  reports: list,
  connections: list,
  definition: z.object({
    schemaVersion: z.literal(2),
    workflows: z.array(z.object({id: z.string(), kind: z.string()})).nonempty(),
  }),
  catalog: z.array(z.object({action: z.string(), kinds: list, ports: list, fields: list})).nonempty(),
  dispatch: z.array(z.object({workflow: z.string(), sources: list})),
});
export function checkView(project: Project, value: unknown) {
  const parsed = view.safeParse(value);
  if (!parsed.success || parsed.data.project.id !== project.id) throw Error('Incompatible factory editor view.');
  const dispatch = new Set(parsed.data.dispatch.map((entry) => entry.workflow));
  for (const flow of parsed.data.definition.workflows) {
    if (!dispatch.has(flow.id) || !project.roles.some((role) => role.id === flow.kind))
      throw Error('Each workflow must have a configured role and dispatch options.');
  }
}

// Only the selected trusted repository chooses provider settings. Process and bridge
// configuration remain under the local launcher's control.
export function runnerEnvironment(keys: string[], env: NodeJS.ProcessEnv) {
  const allowed: NodeJS.ProcessEnv = {};
  for (const key of keys) {
    if (
      typeof key !== 'string' ||
      !/^[A-Z][A-Z0-9_]*$/.test(key) ||
      /^(?:ORGOPS_|NEST_|NODE_|LD_|DYLD_|TSX_|FACTORY_(?:AGENT|REPO|CHANNEL|NODE|TSX|API|CANVAS)$|(?:HOME|PATH|SHELL|ENV|BASH_ENV|BASHOPTS|SHELLOPTS|IFS)$)/.test(
        key
      )
    )
      throw Error('Disallowed runner environment setting.');
    if (env[key] !== undefined) allowed[key] = env[key];
  }
  return allowed;
}
export async function loadProject(repo: string): Promise<ProjectModule> {
  const adapter = await import(pathToFileURL(join(repo, '.factory', 'project.mjs')).href);
  checkProject(adapter);
  return adapter;
}
