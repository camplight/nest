import {registerPublisherX} from './publisher-x';
import {DEFAULT_AGENT_MODEL_ID,defaultModelReference,ProjectNamingModelUnavailableError} from '@nest/orgops-client';
import {registerDashboardActivityRoutes} from './dashboard-activity';
import {registerModelPickerRoutes} from './model-picker';
import {createProjectNamingWorker,NamingStepError} from './project-naming-worker';
import {registerCollaborationRoutes} from './collaboration';
import { registerDemoRoutes } from './demos';
import type {ProjectNamer} from './project-naming';
import {registerAgentManagementRoutes,type AgentManagementConfig} from './agent-management';
import {createAgentLocks,registerAgentSkillRoutes} from './agent-skills';
import {registerAgentRequestRoutes} from './agent-requests';
import {registerMessageRoutes} from './messages';
import {registerIntegrationRoutes} from "./integrations/routes";
import {composioConfigFromEnv,createComposioProvider} from "./integrations/composio";
import {unipileConfigFromEnv,createUnipileProvider} from "./integrations/unipile";
import type {ConnectionProvider} from "./integrations/provider";
import { registerAgentModelRoutes } from './agent-models';
import { registerOnboardingRoutes, type PersonalAgentConfig } from './onboarding';
import { registerCommunityRoutes } from './community';
import { registerProjectRoutes } from './projects';
import { registerChatPreferenceRoutes } from './chat-preferences';
import { createOnboardingLooks } from './onboarding-looks';
import { registerCanvasRoutes } from './canvases';
import { createCanvasPresenceGateway } from './canvas-presence-socket';
import { createCanvasChatAccess } from './canvas-chat-access';
import { registerCanvasContextRoutes } from './canvas-context';
import { createContextFiles } from './context-files';
import { createContextAgents } from './context-agents';
import { createSwitchyard } from './flows/identity';
import { createSummarizer, type Summarize } from './flows/summarize';
import { registerFlowRoutes } from './flows/routes';
import { createHandoffWorker } from './flows/handoff';
import { createSchedules } from './flows/schedules';
import { createHooks, registerHookEndpoint } from './flows/hooks';
import { createAppTriggers } from './flows/app-triggers';
import { randomUUID } from 'node:crypto';
import { watchEngine } from './flows/engine-watch';
import { registerProjectAccessRoutes } from './project-access';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { openProductDb, type ProductDb } from '@nest/db';
import { BrandingSchema } from '@nest/schemas';
import { createOnboardingCatalogue } from './onboarding-apps';
import { createOrgOpsClient, productHeaders, type OrgOpsClient } from '@nest/orgops-client';
import { createMemoryModeRecorder, registerAgentMemoryRoutes } from './agent-memory';
import { registerChannelArchiveRoutes } from './channel-archive';
import { createContextCompactionWorker } from './context-compaction-worker';
import { createReplyNudgeWorker } from './reply-nudge-worker';
import type { HistorySummarizer } from './context-compaction';

export function createApp(config: { demoRoot?: string; projectNamer?:ProjectNamer; projectNamingModelId?:string; agentManagement?:AgentManagementConfig; connections?: ConnectionProvider | null; additionalConnections?: ConnectionProvider[]; connectionEngineToken?:string; defaultAgentModelId?: string; personalAgent?: PersonalAgentConfig; store?: ProductDb; orgops?: OrgOpsClient; dbPath?: string; orgopsUrl?: string; canvasEnabled?: boolean; compaction?: {engineToken?:string; summarize?:HistorySummarizer; now?:()=>number}; contextFilesDir?: string; contextSetupWaitMs?: number; switchyardName?: string; projectNamingLog?: (line: string) => void; switchyardCreator?: string; switchyardWorkspaceRoot?: string; summarize?: Summarize; flowsNow?: () => number; composioWebhookSecret?: string; onboardingApps?: string[] } = {}) {
  const store = config.store ?? openProductDb(config.dbPath ?? resolve(fileURLToPath(new URL('../../../', import.meta.url)), process.env.NEST_PRODUCT_DB_PATH ?? '.nest-product/nest.sqlite'));
  const orgops = config.orgops ?? createOrgOpsClient(config.orgopsUrl ?? process.env.ORGOPS_URL ?? 'http://127.0.0.1:8788');
  const app = new Hono();
  app.onError((error, c) => {
    console.error('Nest request failed:', error.name);
    return c.json({error: 'Upstream service unavailable'}, 502);
  });
  // Webhooks first: POST /api/hooks/<token> is public (no cookie or session is read) and never reaches the engine proxy.
  const canvasEnabled = config.canvasEnabled ?? process.env.NEST_ENABLE_CANVAS === '1';
  // Live presence: after any saved change to a canvas, everyone on it refreshes at once (before every canvas route).
  const canvasPresence = createCanvasPresenceGateway({orgops, store, enabled: canvasEnabled});
  const notifyCanvas = async (c: {req: {method: string; param(name: string): string | undefined}; res: Response}, next: () => Promise<void>) => {
    await next();
    const id = c.req.param('id');
    if (canvasEnabled && id && c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.res.status < 400) canvasPresence.changed(id);
  };
  app.use('/api/canvases/:id', notifyCanvas);
  app.use('/api/canvases/:id/*', notifyCanvas);
  const defaultAgentModelId = config.defaultAgentModelId ?? process.env.NEST_DEFAULT_AGENT_MODEL_ID ?? config.personalAgent?.modelId ?? process.env.NEST_PERSONAL_AGENT_MODEL_ID ?? DEFAULT_AGENT_MODEL_ID;
  // Nest's stopped service agent: it joins linked chats and posts hand-offs, runs, webhook calls and notes as itself.
  const serviceToken = config.connectionEngineToken ?? process.env.NEST_CONNECTION_METADATA_TOKEN ?? process.env.NEST_RUNNER_TOKEN;
  const switchyard = createSwitchyard({
    store, orgops, token: serviceToken,
    name: config.switchyardName ?? process.env.NEST_SWITCHYARD_AGENT_NAME, defaultModelId: defaultAgentModelId,
    creator: config.switchyardCreator ?? process.env.NEST_MANAGEMENT_AGENT_NAME,
    workspaceRoot: config.switchyardWorkspaceRoot ?? resolve(fileURLToPath(new URL('../../../', import.meta.url)), process.env.NEST_ENGINE_DATA_DIR ?? '.nest-data', 'workspaces/managed'),
  });
  const hooks = createHooks({store, orgops, token: serviceToken, switchyard, now: config.flowsNow});
  const providerConfig=composioConfigFromEnv();
  const provider=config.connections===null?undefined:config.connections??(providerConfig?createComposioProvider(providerConfig):undefined);
  // App events: the secret of the Composio project's webhook subscription, which the operator sets up (never Nest).
  const composioWebhookSecret = ('composioWebhookSecret' in config ? config.composioWebhookSecret : process.env.NEST_COMPOSIO_WEBHOOK_SECRET) || undefined;
  const appTriggers = createAppTriggers({store, hooks, switchyard, provider, secret: composioWebhookSecret});
  registerHookEndpoint(app, {hooks, enabled: canvasEnabled, appEvents: appTriggers});
  registerDemoRoutes(app, {orgops, root: config.demoRoot ?? resolve(fileURLToPath(new URL('../../../', import.meta.url)), process.env.NEST_DEMO_ROOT ?? '.nest-data/demos')});
  app.get('/health', async c => {
    try {
      const response = await orgops.request('/health', {signal: AbortSignal.timeout(5000)});
      return c.json({status: response.ok ? 'ok' : 'degraded', service: 'nest-api', engine: 'orgops'}, response.ok ? 200 : 503);
    } catch { return c.json({status: 'degraded', service: 'nest-api', engine: 'orgops'}, 503); }
  });
  app.get('/api/branding', c => { c.header('Cache-Control', 'no-store'); return c.json(store.branding()); });
  app.get('/api/branding/access', async c => {
    c.header('Cache-Control', 'no-store');
    const user = await orgops.currentHuman(c.req.raw.headers);
    if (!user) return c.json({error: 'Unauthorized'}, 401);
    return c.json({canManage: await orgops.isOwner(user, c.req.raw.headers)});
  });
  app.put('/api/branding', bodyLimit({maxSize: 360_000, onError: c => c.json({error: 'Logo is too large'}, 413)}), async c => {
    const user = await orgops.currentHuman(c.req.raw.headers);
    if (!user) return c.json({error: 'Unauthorized'}, 401);
    if (!await orgops.isOwner(user, c.req.raw.headers)) return c.json({error: 'Only the instance owner can change branding'}, 403);
    const value = BrandingSchema.safeParse(await c.req.json().catch(() => null));
    if (!value.success) return c.json({error: 'Invalid branding'}, 400);
    return c.json(store.saveBranding(value.data, user.id));
  });
  const unipileConfig = config.connections === undefined ? unipileConfigFromEnv() : undefined;
  const additionalProviders = config.additionalConnections ?? (unipileConfig ? [createUnipileProvider(unipileConfig)] : []);
  // Skills toggles, System setup and app access all rewrite the same agent skill lists.
  const agentLocks=createAgentLocks();
  registerIntegrationRoutes(app,{store,orgops,provider,additionalProviders,locks:agentLocks,engineToken:config.connectionEngineToken??process.env.NEST_CONNECTION_METADATA_TOKEN??process.env.NEST_RUNNER_TOKEN});
  registerPublisherX(app, orgops, process.env.NEST_PUBLISHER_X_ORIGIN && process.env.NEST_PUBLISHER_X_USERNAME && process.env.NEST_RUNNER_TOKEN ? {origin:process.env.NEST_PUBLISHER_X_ORIGIN,username:process.env.NEST_PUBLISHER_X_USERNAME,engineToken:process.env.NEST_RUNNER_TOKEN} : undefined);
  registerAgentModelRoutes(app, orgops, defaultAgentModelId, createMemoryModeRecorder({store, orgops, now: config.compaction?.now}));
  registerDashboardActivityRoutes(app,orgops);
  registerModelPickerRoutes(app, orgops, {engineToken:config.connectionEngineToken??process.env.NEST_RUNNER_TOKEN});
  const managementName = process.env.NEST_MANAGEMENT_AGENT_NAME;
  const managementId = process.env.NEST_MANAGEMENT_AGENT_ID;
  const managementKey = process.env.NEST_RUNNER_TOKEN;
  const agentManagement = config.agentManagement ?? (
    managementName && managementId && managementKey && defaultAgentModelId ? {
      agentName: managementName, agentId: managementId, engineToken: managementKey,
      defaultModelId: defaultAgentModelId,
      workspaceRoot: resolve(fileURLToPath(new URL('../../../', import.meta.url)), process.env.NEST_ENGINE_DATA_DIR ?? '.nest-data', 'workspaces/managed'),
    } : undefined
  );
  registerAgentManagementRoutes(app, {orgops, store, config: agentManagement, locks: agentLocks});
  registerAgentSkillRoutes(app, {orgops, store, config: agentManagement, locks: agentLocks});
  const catalogue=createOnboardingCatalogue({toolkits:config.onboardingApps ?? (config.connections===undefined && providerConfig ? Object.keys(providerConfig.authConfigs) : []), provider});
  // Agents' context keys and reads (created here so the starter canvas can settle its chats' homes).
  const contextAgents = createContextAgents({store, orgops, engineToken: config.connectionEngineToken ?? process.env.NEST_CONNECTION_METADATA_TOKEN ?? process.env.NEST_RUNNER_TOKEN, setupWaitMs: config.contextSetupWaitMs});
  registerOnboardingRoutes(app, {store, orgops, looks:createOnboardingLooks({db:store.db, orgops, service:serviceToken?orgops.service(serviceToken):undefined, canvases:store.canvases, homes:store.canvasContext, agents:contextAgents, readOnlyTools:catalogue.readOnlyTools, canvasEnabled}), config:config.personalAgent && {...config.personalAgent, modelId:defaultAgentModelId ?? config.personalAgent.modelId}, defaultModelId:defaultAgentModelId, connectionsAvailable:Boolean(provider || additionalProviders.length), catalogue});
  registerMessageRoutes(app, {store,orgops});
  registerCollaborationRoutes(app,{store,orgops,engineToken:config.connectionEngineToken??process.env.NEST_CONNECTION_METADATA_TOKEN??process.env.NEST_RUNNER_TOKEN});
  registerAgentRequestRoutes(app,{store,orgops,engineToken:config.connectionEngineToken??process.env.NEST_CONNECTION_METADATA_TOKEN??process.env.NEST_RUNNER_TOKEN});
  // Without a naming or management agent, naming and summaries read the Switchyard agent's provider env (read-only; it is never started).
  // The fallback applies only to the adopted agent (pinned by id); a same-named stranger is never read.
  const namingAgent=async():Promise<{agentName?:string;agentId?:string}>=>{
    const named=process.env.NEST_PROJECT_NAMING_AGENT_NAME||managementName;
    if(named)return {agentName:named,agentId:named===managementName?managementId:undefined};
    const adopted=await switchyard.adopted();
    return adopted?{agentName:adopted.name,agentId:adopted.id}:{};
  };
  registerProjectAccessRoutes(app, {store, orgops});
  registerProjectRoutes(app, {
    store,orgops,engineToken:config.connectionEngineToken??process.env.NEST_CONNECTION_METADATA_TOKEN??process.env.NEST_RUNNER_TOKEN,
  });
  registerChatPreferenceRoutes(app, {store, orgops});
  registerCommunityRoutes(app, {store, orgops});
  // Context files stay out of the engine's files/ tree, which agents' shells can read.
  const contextFiles = createContextFiles(config.contextFilesDir ?? resolve(fileURLToPath(new URL('../../../', import.meta.url)), process.env.NEST_CONTEXT_FILES_DIR ?? '.nest-product/context-files'));
  // Agents' context keys and reads; the agent routes sit outside /api/canvases and before the engine proxy.
  contextAgents.registerRoutes(app, {enabled: canvasEnabled, files: contextFiles});
  // Summaries reuse the project-naming model path: the default model and its provider keys only.
  const summarize = config.summarize ?? createSummarizer({store, model: async () => {
    if (!managementKey) return null;
    const response = await orgops.request('/api/models', {headers: {'x-orgops-runner-token': managementKey}});
    if (!response.ok) return null;
    const reference = defaultModelReference(defaultAgentModelId, orgops.nativeModels(await response.json()));
    if (!reference) return null;
    const env = await orgops.projectNamingEnv({model: reference, token: managementKey, ...await namingAgent()});
    return {model: reference, env};
  }});
  // The hand-off worker holds the flows lease; config.flowsNow is the flows clock. Schedules live on the engine's recurring schedules.
  const flowsHolder = randomUUID();
  const handoff = createHandoffWorker({store, orgops, token: serviceToken, switchyard, summarize, now: config.flowsNow, holder: flowsHolder});
  const schedules = createSchedules({store, orgops, token: serviceToken, switchyard, now: config.flowsNow});
  registerFlowRoutes(app, {store, orgops, enabled: canvasEnabled, switchyard, worker: handoff, summarize, schedules, hooks, appTriggers});
  const flows = {
    enabled: canvasEnabled,
    /** One flows tick: hand-offs, then the schedules' checks. */
    tick: async () => { await handoff.tick(); await schedules.tick(); },
    /** Wake the worker when a linked chat's turn completes; null without a service token. */
    watch: (baseUrl: string) => serviceToken ? watchEngine({baseUrl, token: serviceToken, onTurnCompleted: handoff.wake}) : null,
  };
  // Before the canvas routes, whose /api/canvases/* catch-all would otherwise answer 404 first.
  registerCanvasContextRoutes(app, {store, orgops, enabled: canvasEnabled, files: contextFiles, agents: contextAgents});
  registerCanvasRoutes(app, {store, orgops, enabled: canvasEnabled, files: contextFiles, agents: contextAgents, here: canvasId => canvasPresence.here(canvasId), changed: canvasId => canvasPresence.changed(canvasId),
    chatAccess: createCanvasChatAccess({store, orgops, token: serviceToken})});
  // Unknown product endpoints do not fall through to a privileged service account.
  app.all('/api/branding/*', c => c.json({error: 'Not found'}, 404));
  const forward = async (source: Request) => {
    const url = new URL(source.url);
    const headers = new Headers(source.headers);
    headers.set('x-forwarded-host', url.host);
    headers.set('x-forwarded-proto', source.headers.get('x-forwarded-proto') ?? url.protocol.slice(0, -1));
    const init: RequestInit & {duplex?: string} = { method: source.method, headers, signal: source.signal };
    if (!['GET', 'HEAD'].includes(source.method)) { init.body = source.body; init.duplex = 'half'; }
    const response = await orgops.request(url.pathname + url.search, init);
    return new Response(response.body, { status: response.status, headers: productHeaders(response.headers) });
  };
  const proxy = (c: any) => forward(c.req.raw as Request);
  registerAgentMemoryRoutes(app, {store, orgops, forward, now: config.compaction?.now});
  registerChannelArchiveRoutes(app, {store, orgops, forward});
  app.all('/api/*', proxy);
  app.all('/v1/*', proxy);
  const projectNaming=createProjectNamingWorker({store,namer:config.projectNamer,log:config.projectNamingLog,context:async(projectId,requestId)=>{
    const project=store.projects.project(projectId);
    if(!project)return null;
    const receipt=store.db.prepare('SELECT event_id,sender_name FROM product_message_requests WHERE id=? AND channel_id=? AND sender_id=? AND delivered_at IS NOT NULL').get(requestId,project.channelId,project.ownerId) as {event_id:string;sender_name:string}|undefined;
    if(!receipt)return null;
    const input=await orgops.projectNamingContext({token:managementKey,modelId:config.projectNamingModelId??process.env.NEST_PROJECT_NAMING_MODEL_ID??defaultAgentModelId,preferFastModel:!config.projectNamingModelId&&!process.env.NEST_PROJECT_NAMING_MODEL_ID,eventId:receipt.event_id,channelId:project.channelId,ownerId:project.ownerId,senderName:receipt.sender_name}).catch(error=>{throw error instanceof ProjectNamingModelUnavailableError?new NamingStepError('model unavailable'):error;});
    if(!input)return null;
    const env=config.projectNamer?undefined:await orgops.projectNamingEnv({model:input.model,token:managementKey,...await namingAgent()}).catch(()=>{throw new NamingStepError('provider unavailable');});
    return {...input,env};
  }});
  const compactionToken = config.compaction ? config.compaction.engineToken : managementKey;
  const contextCompaction = createContextCompactionWorker({store, engine: compactionToken ? orgops.contextCompaction(compactionToken) : null, summarize: config.compaction?.summarize, now: config.compaction?.now});
  // Same service token as compaction: both read engine events and post as Nest.
  const replyNudges = createReplyNudgeWorker({store, engine: compactionToken ? orgops.replyNudges(compactionToken) : null, now: config.compaction?.now});
  return { app, store, orgops, canvasPresence, projectNaming, contextAgents, switchyard, summarize, handoff, schedules, hooks, flows, contextCompaction, replyNudges };
}
