import {registerPublisherX} from './publisher-x';
import {DEFAULT_AGENT_MODEL_ID} from '@nest/orgops-client';
import {registerDashboardActivityRoutes} from './dashboard-activity';
import {registerModelPickerRoutes} from './model-picker';
import {createProjectNamingWorker} from './project-naming-worker';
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
import { registerProjectAccessRoutes } from './project-access';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { openProductDb, type ProductDb } from '@nest/db';
import { BrandingSchema } from '@nest/schemas';
import { createOrgOpsClient, productHeaders, type OrgOpsClient } from '@nest/orgops-client';
import { registerAgentMemoryRoutes } from './agent-memory';
import { createContextCompactionWorker } from './context-compaction-worker';
import { createReplyNudgeWorker } from './reply-nudge-worker';
import type { HistorySummarizer } from './context-compaction';

export function createApp(config: { demoRoot?: string; projectNamer?:ProjectNamer; projectNamingModelId?:string; agentManagement?:AgentManagementConfig; connections?: ConnectionProvider | null; additionalConnections?: ConnectionProvider[]; connectionEngineToken?:string; defaultAgentModelId?: string; personalAgent?: PersonalAgentConfig; compaction?: {engineToken?:string; summarize?:HistorySummarizer; now?:()=>number}; store?: ProductDb; orgops?: OrgOpsClient; dbPath?: string; orgopsUrl?: string } = {}) {
  const store = config.store ?? openProductDb(config.dbPath ?? resolve(fileURLToPath(new URL('../../../', import.meta.url)), process.env.NEST_PRODUCT_DB_PATH ?? '.nest-product/nest.sqlite'));
  const orgops = config.orgops ?? createOrgOpsClient(config.orgopsUrl ?? process.env.ORGOPS_URL ?? 'http://127.0.0.1:8788');
  const app = new Hono();
  app.onError((error, c) => {
    console.error('Nest request failed:', error.name);
    return c.json({error: 'Upstream service unavailable'}, 502);
  });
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
  const providerConfig=composioConfigFromEnv();
  const provider=config.connections===null?undefined:config.connections??(providerConfig?createComposioProvider(providerConfig):undefined);
  const unipileConfig = config.connections === undefined ? unipileConfigFromEnv() : undefined;
  const additionalProviders = config.additionalConnections ?? (unipileConfig ? [createUnipileProvider(unipileConfig)] : []);
  // Skills toggles, System setup and app access all rewrite the same agent skill lists.
  const agentLocks=createAgentLocks();
  registerIntegrationRoutes(app,{store,orgops,provider,additionalProviders,locks:agentLocks,engineToken:config.connectionEngineToken??process.env.NEST_CONNECTION_METADATA_TOKEN??process.env.NEST_RUNNER_TOKEN});
  registerPublisherX(app, orgops, process.env.NEST_PUBLISHER_X_ORIGIN && process.env.NEST_PUBLISHER_X_USERNAME && process.env.NEST_RUNNER_TOKEN ? {origin:process.env.NEST_PUBLISHER_X_ORIGIN,username:process.env.NEST_PUBLISHER_X_USERNAME,engineToken:process.env.NEST_RUNNER_TOKEN} : undefined);
  const defaultAgentModelId = config.defaultAgentModelId ?? process.env.NEST_DEFAULT_AGENT_MODEL_ID ?? config.personalAgent?.modelId ?? process.env.NEST_PERSONAL_AGENT_MODEL_ID ?? DEFAULT_AGENT_MODEL_ID;
  registerAgentModelRoutes(app, orgops, defaultAgentModelId);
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
  registerOnboardingRoutes(app, {store, orgops, config:config.personalAgent && {...config.personalAgent, modelId:defaultAgentModelId ?? config.personalAgent.modelId}, defaultModelId:defaultAgentModelId, connectionsAvailable:Boolean(provider || additionalProviders.length)});
  registerMessageRoutes(app, {store,orgops});
  registerCollaborationRoutes(app,{store,orgops,engineToken:config.connectionEngineToken??process.env.NEST_CONNECTION_METADATA_TOKEN??process.env.NEST_RUNNER_TOKEN});
  registerAgentRequestRoutes(app,{store,orgops,engineToken:config.connectionEngineToken??process.env.NEST_CONNECTION_METADATA_TOKEN??process.env.NEST_RUNNER_TOKEN});
  const namingSource=process.env.NEST_PROJECT_NAMING_AGENT_NAME??managementName;
  registerProjectAccessRoutes(app, {store, orgops});
  registerProjectRoutes(app, {
    store,orgops,engineToken:config.connectionEngineToken??process.env.NEST_CONNECTION_METADATA_TOKEN??process.env.NEST_RUNNER_TOKEN,
  });
  registerCommunityRoutes(app, {store, orgops});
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
  app.all('/api/*', proxy);
  app.all('/v1/*', proxy);
  const projectNaming=createProjectNamingWorker({store,namer:config.projectNamer,context:async(projectId,requestId)=>{
    const project=store.projects.project(projectId);
    if(!project)return null;
    const receipt=store.db.prepare('SELECT event_id,sender_name FROM product_message_requests WHERE id=? AND channel_id=? AND sender_id=? AND delivered_at IS NOT NULL').get(requestId,project.channelId,project.ownerId) as {event_id:string;sender_name:string}|undefined;
    if(!receipt)return null;
    const input=await orgops.projectNamingContext({token:managementKey,modelId:config.projectNamingModelId??process.env.NEST_PROJECT_NAMING_MODEL_ID??defaultAgentModelId,preferFastModel:!config.projectNamingModelId&&!process.env.NEST_PROJECT_NAMING_MODEL_ID,eventId:receipt.event_id,channelId:project.channelId,ownerId:project.ownerId,senderName:receipt.sender_name});
    if(!input)return null;
    const env=config.projectNamer?undefined:await orgops.projectNamingEnv({model:input.model,token:managementKey,agentName:namingSource,agentId:namingSource===managementName?managementId:undefined});
    return {...input,env};
  }});
  const compactionToken = config.compaction ? config.compaction.engineToken : managementKey;
  const contextCompaction = createContextCompactionWorker({store, engine: compactionToken ? orgops.contextCompaction(compactionToken) : null, summarize: config.compaction?.summarize, now: config.compaction?.now});
  // Same service token as compaction: both read engine events and post as Nest.
  const replyNudges = createReplyNudgeWorker({store, engine: compactionToken ? orgops.replyNudges(compactionToken) : null, now: config.compaction?.now});
  return { app, store, orgops, projectNaming, contextCompaction, replyNudges };
}
