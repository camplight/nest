import {fork, type ChildProcess} from 'node:child_process';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import type {Server} from 'node:http';
import {join, resolve} from 'node:path';
import {linkNest} from '../scripts/setup.mjs';
import {createServer} from 'node:net';
import {parseArgs} from 'node:util';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {serve} from '@hono/node-server';
import {createFactoryApp} from './routes';
import {connectEngine} from './engine';
import {artifactReader, demoPath, localSession} from './artifacts';
import {connectSockets, prepareFlows, registerNative, systemAgent} from './native';
import {provisionCanvas} from './canvas';
import {loadProject, runnerEnvironment, checkView} from './project';
import {managedAgents, type Factory} from './protocol';

const {values} = parseArgs({
  options: {repo: {type: 'string'}, port: {type: 'string', default: '4890'}, canvas: {type: 'boolean'}},
});
if (!values.repo) throw Error('Usage: npm start -- --repo /path/to/project [--port 4890] [--canvas]');
const repo = realpathSync(values.repo),
  port = Number(values.port);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid local port');
const root = resolve(import.meta.dirname, '..');
const nest = linkNest(root, process.env.NEST_ROOT, {requireExisting: true});
const workspace = join(root, 'dist/nest');
if (values.canvas && !existsSync(join(workspace, 'index.html')))
  throw Error('Build the native workspace using npm run build:nest.');
const runtime = join(root, '.state', createHash('sha256').update(repo).digest('hex').slice(0, 20));
// Both profiles operate the same project history. Only one scheduler may run.
const directory = values.canvas ? join(runtime, 'canvas') : runtime;
const runnerFile = join(directory, 'runner-id'),
  lockFile = join(runtime, 'supervisor.pid');
const token = randomBytes(32).toString('base64url');
process.umask(0o077);
mkdirSync(directory, {recursive: true});
try {
  const pid = Number(readFileSync(lockFile, 'utf8'));
  process.kill(pid, 0);
  throw new Error('A local factory is already running for this checkout');
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === 'ESRCH') rmSync(lockFile, {force: true});
  else if (code !== 'ENOENT') throw error;
}
writeFileSync(lockFile, String(process.pid), {flag: 'wx'});
process.once('exit', () => rmSync(lockFile, {force: true}));

let shuttingDown = false;
const children: ChildProcess[] = [];
let factory: Factory | undefined;
let timer: NodeJS.Timeout | undefined;
let server: ReturnType<typeof serve> | undefined;

async function stop(code: number) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(timer);
  server?.close();
  for (const child of children.reverse()) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const exited = once(child, 'exit').catch(() => undefined);
    child.kill('SIGTERM');
    const kill = setTimeout(() => child.kill('SIGKILL'), 8000);
    await exited;
    clearTimeout(kill);
  }
  factory?.close();
  process.exit(code);
}
process.once('SIGINT', () => void stop(0));
process.once('SIGTERM', () => void stop(0));

function spawn(component: 'runner' | 'api' | 'product', extra: NodeJS.ProcessEnv) {
  if (shuttingDown) throw Error('Stopping');
  const child = fork(join(root, 'server/child.ts'), [component], {
    cwd: nest,
    execArgv: ['--import', 'tsx'],
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: {
      HOME: process.env.HOME,
      USER: process.env.USER,
      PATH: process.env.PATH,
      LANG: process.env.LANG,
      NEST_ENGINE_DATA_DIR: join(directory, 'engine'),
      NEST_FILES_DIR: join(directory, 'files'),
      NEST_RUNNER_ID_FILE: runnerFile,
      ORGOPS_BILLING_AUTO_SYNC: '0',
      ORGOPS_FEDERATION_SYNC_INTERVAL_MS: '0',
      ...extra,
    },
  });
  children.push(child);
  child.once('exit', (code) => {
    if (!shuttingDown) {
      console.error(`Isolated ${component} exited (${code ?? 'signal'}).`);
      void stop(1);
    }
  });
  return child;
}

function saved(path: string, create: () => string) {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const value = create();
    writeFileSync(path, value, {flag: 'wx'});
    return value;
  }
}

// Stock Nest starts each HTTP API on a configured port. Ask the OS for a free
// loopback port, then wait for the corresponding child to load before using it.
async function launchApi(component: 'api' | 'product', extra: NodeJS.ProcessEnv) {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  if (!address || typeof address === 'string') throw Error('No local port available');
  const port = String(address.port),
    origin = 'http://127.0.0.1:' + port;
  const closed = once(socket, 'close');
  socket.close();
  await closed;
  const child = spawn(
    component,
    component === 'api'
      ? {...extra, ORGOPS_BIND_HOST: '127.0.0.1', ORGOPS_PORT: port}
      : {...extra, NEST_BIND_HOST: '127.0.0.1', PORT: port}
  );
  const timeout = AbortSignal.timeout(30000);
  while ((await once(child, 'message', {signal: timeout}))[0] !== 'started') {}
  while (!timeout.aborted && !shuttingDown) {
    try {
      const check = await fetch(origin + '/health', {signal: timeout, redirect: 'error'});
      const info = (await check.json()) as {service?: string};
      if (check.ok && (component !== 'product' || info.service === 'nest-api')) return origin;
    } catch {}
    await sleep(100);
  }
  throw Error('Local Nest health check failed');
}

async function start() {
  const adapter = await loadProject(repo);
  const {project} = adapter;
  const readerEnv = runnerEnvironment(adapter.runnerEnv, process.env);
  const core = adapter.createFactory();
  factory = core;
  if (typeof core.validateDefinition !== 'function') throw Error('Missing workflow validator.');
  checkView(project, adapter.present(core.getState()));
  // Reserve the browser port before starting any schedulers.
  let app: ReturnType<typeof createFactoryApp> | undefined;
  server = serve({
    fetch: (req) => app?.fetch(req) ?? new Response('Starting local factory', {status: 503}),
    hostname: '127.0.0.1',
    port,
  });
  await once(server, 'listening');
  const runnerId = saved(runnerFile, randomUUID);
  const password = saved(join(directory, 'owner'), () => randomBytes(32).toString('base64url'));
  const api = await launchApi('api', {
    ORGOPS_ADMIN_USER: 'local',
    ORGOPS_ADMIN_PASS: password,
    ORGOPS_RUNNER_TOKEN: token,
    ORGOPS_MASTER_KEY: saved(join(directory, 'master'), () => randomBytes(32).toString('base64')),
  });
  const origin = await launchApi('product', {
    ORGOPS_URL: api,
    NEST_PRODUCT_DB_PATH: join(directory, 'product.sqlite'),
    NEST_CONTEXT_FILES_DIR: join(directory, 'context'),
    NEST_DEMO_ROOT: join(root, 'dist/demos'),
    ...(values.canvas && {
      NEST_ENABLE_CANVAS: '1',
      NEST_CONNECTION_METADATA_TOKEN: token,
      NEST_MANAGEMENT_AGENT_NAME: systemAgent,
    }),
  });
  const session = localSession(origin, password);
  const asset = artifactReader(session);
  const html = await asset(demoPath);
  await html.body?.cancel();
  if (!html.ok) throw Error('Build the local software factory using npm run build.');
  const agents = managedAgents(project);
  if (values.canvas) await prepareFlows(session.request, directory, agents);
  const engine = await connectEngine({
    origin,
    token,
    runnerId,
    workspaces: join(directory, 'workspaces'),
    factory: core,
    project,
    canvas: values.canvas ? session.request : undefined,
  });
  const canvas = values.canvas
    ? await provisionCanvas({request: session.request, engine, project, directory})
    : undefined;
  spawn('runner', {
    ...readerEnv,
    NEST_RUNNER_API_URL: api,
    ORGOPS_RUNNER_TOKEN: token,
    ORGOPS_RUNNER_NAME: 'Local factory',
    ORGOPS_RUNNER_POLL_FALLBACK_INTERVAL_MS: '1000',
    ORGOPS_RUNNER_DRAIN_MS: '3000',
    FACTORY_REPO: repo,
    FACTORY_NODE: process.execPath,
    FACTORY_TSX: import.meta.resolve('tsx'),
    FACTORY_AGENT: join(root, 'server/agent.ts'),
    FACTORY_API: origin,
    ...(canvas && {FACTORY_CANVAS: '1'}),
  });
  const deadline = Date.now() + 30000;
  while (!(await engine.status()).online) {
    if (shuttingDown) return;
    if (Date.now() > deadline) throw Error('Local runner did not register');
    await sleep(250);
  }
  timer = setInterval(() => void engine.sync(), 5000);
  app = createFactoryApp({
    repo,
    factory: core,
    engine,
    project,
    present: adapter.present,
    validateDispatch: adapter.validateDispatch,
    asset,
    port,
    canvas,
  });
  if (canvas) {
    registerNative(app, workspace, canvas.id, session.request, agents);
    connectSockets(server as Server, port, session);
  }
  console.log(`Nest factory ready at http://127.0.0.1:${port}/`);
}
start().catch((error) => {
  console.error('Factory startup failed:', error instanceof Error ? error.message : 'Unknown error');
  void stop(1);
});
