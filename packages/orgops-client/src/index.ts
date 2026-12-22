export const DEFAULT_AGENT_MODEL_ID = 'openrouter:z-ai/glm-5.3';
export function defaultModelReference(id:string|undefined,models:{id:string;reference:string}[]) {
  return models.find(m=>m.id===id||m.reference===id)?.reference ?? (id===DEFAULT_AGENT_MODEL_ID?DEFAULT_AGENT_MODEL_ID:null);
}
import {agentInstructionBody, agentInstructionResponse, isAgentSettingsPath} from './agent-instructions';
import {voiceJoinBody} from './voice-request';
import {serviceClient, EngineError, engineError, type EngineSchedule, type EngineScheduleInput, type EngineSchedulePatch} from './service';
export {serviceClient, EngineError, EngineUnreachableError, isEngineOutage, type EngineEvent, type EngineChannel, type EngineSchedule, type EngineScheduleInput, type EngineSchedulePatch, type ServiceAgent, type ServiceClient, type ServicePost} from './service';

/** Engine providers Nest offers as native agent models (the upstream LLM library supports each). */
export const NATIVE_MODEL_PROVIDERS = ['openai','anthropic','openrouter','or','openai-compatible'] as const;
const openRouterKeys = ['OPENROUTER_API_KEY','OPENROUTER_BASE_URL','OPENROUTER_HTTP_REFERER','OPENROUTER_APP_TITLE'];
/**
 * Engine secret names a provider's model calls read. `required` must all be set
 * for a call to work; the rest are optional overrides.
 */
export function providerEnvKeys(providerOrReference: string): {required:string[]; keys:string[]} {
  const provider = providerOrReference.split(':')[0];
  if (provider === 'anthropic') return {required:['ANTHROPIC_API_KEY'], keys:['ANTHROPIC_API_KEY']};
  if (provider === 'openrouter' || provider === 'or') return {required:['OPENROUTER_API_KEY'], keys:openRouterKeys};
  if (provider === 'openai-compatible') {
    const keys = ['OPENAI_COMPATIBLE_API_KEY','OPENAI_COMPATIBLE_BASE_URL'];
    return {required:keys, keys};
  }
  return {required:['OPENAI_API_KEY'], keys:['OPENAI_API_KEY']};
}

export type Human = { id: string; username: string; mustChangePassword: boolean; createdAt?: number };
const hopHeaders = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'content-length'];

export function engineHeaders(input: HeadersInit): Headers {
  const headers = new Headers(input);
  const connectionTokens = (headers.get('connection') ?? '').split(',').map(x => x.trim()).filter(Boolean);
  for (const key of [...hopHeaders, ...connectionTokens]) headers.delete(key);
  for (const suffix of ['runner-token', 'agent-name', 'channel-id']) {
    const value = headers.get(`x-nest-${suffix}`);
    if (value !== null) headers.set(`x-orgops-${suffix}`, value);
    headers.delete(`x-nest-${suffix}`);
  }
  const cookies = (headers.get('cookie') ?? '').split(';').map(x => x.trim());
  const nest = cookies.find(x => x.startsWith('nest_session='));
  if (nest !== undefined) {
    headers.set('cookie', [...cookies.filter(x => !/^(nest_session|orgops_session)=/.test(x)), `orgops_session=${nest.slice('nest_session='.length)}`].filter(Boolean).join('; '));
  }
  return headers;
}

export function productHeaders(input: Headers): Headers {
  const headers = new Headers(input);
  for (const key of hopHeaders) headers.delete(key);
  // fetch transparently decompresses the body. Do not forward stale encoding/length.
  headers.delete('content-encoding');
  headers.delete('set-cookie');
  for (const cookie of input.getSetCookie()) headers.append('set-cookie', cookie.replace(/^orgops_session=/, 'nest_session='));
  return headers;
}

/** The configured naming model is not an enabled native model; lets callers categorise the failure without reading messages. */
export class ProjectNamingModelUnavailableError extends Error {
  constructor(){super('Project naming model unavailable');this.name='ProjectNamingModelUnavailableError';}
}

export function createOrgOpsClient(baseUrl: string, transport: typeof fetch = fetch) {
  const base = new URL(baseUrl);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw new Error('ORGOPS_URL must be an HTTP origin');
  async function request(path: string, init: RequestInit = {}) {
    if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Expected an engine-relative path');
    const url = new URL(base.origin + path);
    if (url.origin !== base.origin) throw new Error('Invalid engine path');
    const agentSettings = isAgentSettingsPath(url.pathname);
    const method = (init.method ?? 'GET').toUpperCase();
    let body = agentSettings && ['POST', 'PATCH'].includes(method) && init.body != null
      ? await agentInstructionBody(init.body) : init.body;
    if (url.pathname === '/api/voice/rooms/join' && method === 'POST' && body != null) {
      const buffered = await voiceJoinBody(body);
      if (buffered instanceof Response) return buffered;
      body = buffered;
    }
    const response = await transport(url, { ...init, body, headers: engineHeaders(init.headers ?? {}), redirect: 'manual', signal: init.signal ?? AbortSignal.timeout(30_000) });
    return agentSettings && method === 'GET' ? agentInstructionResponse(response) : response;
  }
  async function currentHuman(headers: HeadersInit): Promise<Human | null> {
    // Runner credentials must never turn a product settings request into an owner request.
    const humanHeaders = new Headers(headers);
    for (const name of ['x-nest-runner-token', 'x-orgops-runner-token', 'authorization']) humanHeaders.delete(name);
    const result = await request('/api/auth/me', {headers: humanHeaders});
    if (result.status === 401 || result.status === 403) return null;
    if (!result.ok) throw new Error('OrgOps identity lookup failed');
    const user = await result.json() as Human;
    return user.id && user.username !== 'runner' ? user : null;
  }
  async function isOwner(user: Human, headers: HeadersInit) {
    if (user.mustChangePassword) return false;
    const humanHeaders = new Headers(headers);
    for (const name of ['x-nest-runner-token', 'x-orgops-runner-token', 'authorization']) humanHeaders.delete(name);
    const result = await request('/api/humans', {headers: humanHeaders});
    if (!result.ok) throw new Error('OrgOps owner lookup failed');
    const humans = await result.json() as Human[];
    humans.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id));
    return humans[0]?.id === user.id;
  }
  function humanHeaders(input: HeadersInit) {
    const headers = new Headers(input);
    for (const name of ['authorization', 'x-nest-runner-token', 'x-orgops-runner-token', 'x-nest-agent-name', 'x-orgops-agent-name', 'x-nest-channel-id', 'x-orgops-channel-id']) headers.delete(name);
    return headers;
  }
  async function humanJson<T>(path: string, input: HeadersInit, body?: unknown): Promise<T> {
    const headers = humanHeaders(input);
    if (body !== undefined) headers.set('content-type', 'application/json');
    const result = await request(path, {headers, method: body === undefined ? 'GET' : 'POST', ...(body !== undefined ? {body: JSON.stringify(body)} : {})});
    if (!result.ok) throw new Error(`Engine request failed (${result.status})`);
    return result.json() as Promise<T>;
  }
  async function humanRequest(path: string, input: HeadersInit, method = 'GET', body?: unknown) {
    const headers = humanHeaders(input);
    if (body !== undefined) headers.set('content-type', 'application/json');
    return request(path, {headers, method, ...(body !== undefined ? {body:JSON.stringify(body)} : {})});
  }
  /** Engine recurring schedules as a human: the engine checks the caller may use the channel and target agent. */
  const schedules = {
    async list(input: HeadersInit, channelId?: string): Promise<EngineSchedule[]> {
      const path = `/api/schedules${channelId ? `?channelId=${encodeURIComponent(channelId)}` : ''}`;
      const response = await humanRequest(path, input);
      if (!response.ok) throw new EngineError(response.status, path);
      return response.json() as Promise<EngineSchedule[]>;
    },
    async create(input: HeadersInit, body: EngineScheduleInput): Promise<EngineSchedule> {
      const response = await humanRequest('/api/schedules', input, 'POST', body);
      if (!response.ok) throw await engineError(response, '/api/schedules');
      return response.json() as Promise<EngineSchedule>;
    },
    async patch(input: HeadersInit, id: string, patch: EngineSchedulePatch): Promise<EngineSchedule> {
      const path = `/api/schedules/${encodeURIComponent(id)}`;
      const response = await humanRequest(path, input, 'PATCH', patch);
      if (!response.ok) throw await engineError(response, path);
      return response.json() as Promise<EngineSchedule>;
    },
    /** A schedule already gone (404) counts as removed. */
    async remove(input: HeadersInit, id: string): Promise<void> {
      const path = `/api/schedules/${encodeURIComponent(id)}`;
      const response = await humanRequest(path, input, 'DELETE');
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok && response.status !== 404) throw new EngineError(response.status, path);
    },
  };
  function nativeModels(rows: {id:string; provider:string; modelName:string; enabled:boolean}[]) {
    return rows.filter(m => m.enabled && (NATIVE_MODEL_PROVIDERS as readonly string[]).includes(m.provider) && m.modelName && !m.modelName.includes(':'))
      .map(m => ({id:m.id, provider:m.provider, name:m.modelName, reference:`${m.provider}:${m.modelName}`}));
  }
  async function nativeModelReference(id: string, headers: HeadersInit) {
    const models = await humanJson<{id:string; provider:string; modelName:string; enabled:boolean}[]>('/api/models', headers);
    return defaultModelReference(id,nativeModels(models));
  }
  /** Provider keys only, for the provider of `model` (default OpenRouter); never other agent secrets. */
  async function agentModelEnv(agentName: string, serviceToken: string, model = 'openrouter') {
    if (!serviceToken) throw Error('Model checks are not configured');
    const response = await request('/api/secrets/env', {headers:{'x-orgops-runner-token':serviceToken,'x-orgops-agent-name':agentName}});
    if (!response.ok) throw Error('Agent provider credentials are unavailable');
    const env = await response.json() as Record<string,string>;
    return Object.fromEntries(providerEnvKeys(model).keys.map(key => [key,env[key]])) as Record<string,string|undefined>;
  }
  async function connectionContext(agentName:string, serviceToken:string) {
    if(!serviceToken)throw Error('Integration engine metadata access is not configured');
    const headers={'x-orgops-runner-token':serviceToken};
    async function get<T>(path:string):Promise<T>{const response=await request(path,{headers});if(!response.ok)throw Error('Engine context unavailable');return response.json() as Promise<T>;}
    const [agent,channels,humans]=await Promise.all([
      get<{id:string;name:string;ownerHumanId:string;visibility:string;mode:string}>(`/api/agents/${encodeURIComponent(agentName)}`),
      get<Array<{id:string;name:string;description?:string;kind:string;ownerHumanId:string|null;visibility:string;archivedAt?:number;participants:Array<{subscriberType:string;subscriberId:string}>;shares:unknown[]}>>('/api/channels?includeArchived=1'),
      get<Array<{id:string;username:string}>>('/api/humans'),
    ]);
    return {agent,channels,humans};
  }
  async function assistantDirectory(serviceToken: string) {
    if (!serviceToken) throw Error('Assistant metadata access is not configured');
    const headers = {'x-orgops-runner-token': serviceToken};
    async function get<T>(path: string): Promise<T> {
      const response = await request(path, {headers});
      if (!response.ok) throw Error('Assistant directory unavailable');
      return response.json() as Promise<T>;
    }
    const [agents, humans] = await Promise.all([
      get<Array<{id:string;name:string;ownerHumanId:string|null;visibility:string;mode:string}>>('/api/agents'),
      get<Array<{id:string;username:string}>>('/api/humans'),
    ]);
    return {agents,humans};
  }
  async function projectNamingEnv({token,agentName,agentId,model}:{token?:string;agentName?:string;agentId?:string;model:string}) {
    const {required,keys}=providerEnvKeys(model);
    // The process-env shortcut applies only when every required key is present there.
    if(required.every(key=>process.env[key]))return Object.fromEntries(keys.map(key=>[key,process.env[key]]));
    if(!token||!agentName)throw Error('Project naming provider is unavailable');
    const headers={'x-orgops-runner-token':token};
    const agentResponse=await request(`/api/agents/${encodeURIComponent(agentName)}`,{headers});
    if(!agentResponse.ok)throw Error('Project naming provider is unavailable');
    const agent=await agentResponse.json() as {id:string;allowOwnerHumanSecrets:boolean};
    if((agentId&&agent.id!==agentId)||agent.allowOwnerHumanSecrets!==false)throw Error('Project naming provider is unavailable');
    // Resolve the configured system agent without a channel/team context. Return
    // only provider keys; never pass its other secrets to the model or browser.
    const response=await request('/api/secrets/env',{headers:{...headers,'x-orgops-agent-name':agentName}});
    if(!response.ok)throw Error('Project naming provider is unavailable');
    const resolved=await response.json() as Record<string,string>;
    return Object.fromEntries(keys.map(key=>[key,resolved[key]]));
  }
  async function projectNamingContext(input:{token?:string;modelId?:string;preferFastModel?:boolean;eventId:string;channelId:string;ownerId:string;senderName:string}) {
    if(!input.token||!input.modelId)throw Error('Project naming is not configured');
    const headers={'x-orgops-runner-token':input.token};
    async function read<T>(path:string):Promise<T|null>{
      const response=await request(path,{headers});
      if(response.status===404)return null;
      if(!response.ok)throw Error('Project naming context unavailable');
      return response.json() as Promise<T>;
    }
    const channels=await read<{id:string;ownerHumanId:string|null;archivedAt?:number}[]>('/api/channels?includeArchived=1');
    if(!channels?.some(c=>c.id===input.channelId&&c.ownerHumanId===input.ownerId&&!c.archivedAt))return null;
    const event=await read<{id:string;channelId:string;source:string;type:string;payload:{text?:unknown}}>('/api/events/'+encodeURIComponent(input.eventId));
    if(!event||event.id!==input.eventId||event.channelId!==input.channelId||event.source!=='human:'+input.senderName||event.type!=='message.created'||typeof event.payload.text!=='string')return null;
    const models=await read<{id:string;provider:string;modelName:string;enabled:boolean}[]>('/api/models');
    const available=nativeModels(models??[]);
    const fast=input.preferFastModel?available.find(m=>m.reference==='openrouter:google/gemini-2.5-flash'):undefined;
    const model=fast??available.find(m=>m.id===input.modelId||m.reference===input.modelId);
    if(!model)throw new ProjectNamingModelUnavailableError();
    return {text:event.payload.text,model:model.reference};
  }
  function agentManagement(serviceToken: string, sourceAgentName?: string) {
    if (!serviceToken) throw Error('Agent management is not configured');
    const headers = {'x-orgops-runner-token':serviceToken,...(sourceAgentName?{'x-orgops-agent-name':sourceAgentName}:{})};
    async function read<T>(path:string):Promise<T|null> {
      const response = await request(path,{headers});
      if (response.status === 404) return null;
      if (!response.ok) throw Error('Engine management context unavailable');
      return response.json() as Promise<T>;
    }
    const agent = (name:string) => read<ManagedEngineAgent>(`/api/agents/${encodeURIComponent(name)}`);
    return {
      agent,
      async updateProfile(name:string, profile:{description?:string;systemInstructions?:string}) {
        const response=await request(`/api/agents/${encodeURIComponent(name)}`,{method:'PATCH',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(profile)});
        if(!response.ok)throw Error('Could not update agent profile');
      },
      async configure(name:string, settings:{enabledSkills:string[];alwaysPreloadedSkills:string[];additionalSkillRoots?:string[]}) {
        const response=await request(`/api/agents/${encodeURIComponent(name)}`,{method:'PATCH',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(settings)});
        if(!response.ok)throw Error('Could not configure agent skills');
      },
      async installConnectionCredential(name:string,value:string) {
        const response=await request('/api/secrets',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({key:'NEST_CONNECTION_TOKEN',scopeType:'private',scopeId:name,value})});
        if(!response.ok)throw Error('Could not install connection credential');
      },
      agents: () => read<ManagedEngineAgent[]>('/api/agents'),
      subscribe: (channelId:string, member:{subscriberType:'HUMAN'|'AGENT';subscriberId:string}) => request(`/api/channels/${encodeURIComponent(channelId)}/subscribe`,{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(member)}),
      async context(input:{agentName:string;channelId:string;triggerEventId:string}) {
        const [manager,channels,event,humans,models,runners] = await Promise.all([
          agent(input.agentName),
          read<{id:string;ownerHumanId:string|null;archivedAt?:number;participants:{subscriberType:string;subscriberId:string}[]}[]>('/api/channels?includeArchived=1'),
          read<{id:string;type:string;source:string;channelId?:string;payload:{targetAgentName?:string}}>(`/api/events/${encodeURIComponent(input.triggerEventId)}`),
          read<Human[]>('/api/humans'),
          read<{id:string;provider:string;modelName:string;enabled:boolean}[]>('/api/models'),
          read<{id:string;online:boolean}[]>('/api/runners'),
        ]);
        return {manager,channel:channels?.find(channel=>channel.id===input.channelId)??null,event,humans,models:nativeModels(models??[]),runners};
      },
      create: (body:Record<string,unknown>) => request('/api/agents',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(body)}),
    };
  }
  /** Engine calls made as Nest's service identity (the global runner token). */
  const service = (token: string) => serviceClient(request, token);
  /** Service access for recording connected-app activity in an agent's chat. */
  function connectionActivity(serviceToken: string) {
    if (!serviceToken) throw Error('Connection activity is not configured');
    const headers = {'x-orgops-runner-token':serviceToken};
    return {
      async channel(id:string,signal?:AbortSignal):Promise<ActivityChannel|null> {
        const response = await request('/api/channels?includeArchived=1',{headers,signal});
        if (!response.ok) throw Error('Engine channels unavailable');
        return ((await response.json()) as ActivityChannel[]).find(channel=>channel.id===id)??null;
      },
      async post(event:{type:string;source:string;channelId:string;status:'DELIVERED';idempotencyKey:string;payload:Record<string,unknown>},signal?:AbortSignal) {
        const response = await request('/api/events',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(event),signal});
        if (!response.ok) throw Error(`Engine rejected the activity event (${response.status})`);
      },
    };
  }
  /** Engine reads with Nest's runner token; a missing resource reads as null. */
  function serviceReads(serviceToken: string) {
    const headers = {'x-orgops-runner-token':serviceToken};
    async function read<T>(path:string):Promise<T|null> {
      const response = await request(path,{headers});
      if (response.status === 404) return null;
      if (!response.ok) throw Error('Engine context unavailable');
      return response.json() as Promise<T>;
    }
    const events = async (query:Record<string,string|string[]>) => {
      const params = new URLSearchParams();
      for (const [key,value] of Object.entries(query)) for (const item of [value].flat()) params.append(key,item);
      return (await read<CompactionEvent[]>(`/api/events?${params}`)) ?? [];
    };
    return {headers, read, events};
  }
  /** Service access for Nest's chat compaction through the engine's context API. */
  function contextCompaction(serviceToken: string) {
    if (!serviceToken) throw Error('Context compaction is not configured');
    const {headers, read, events} = serviceReads(serviceToken);
    return {
      /** Context-window telemetry the runner records each turn, oldest first. */
      telemetry: (after:number, limit=500) => events({type:'telemetry.context.window.updated',after:String(after),order:'asc',limit:String(limit)}),
      async latestTelemetryAt() {
        return (await events({type:'telemetry.context.window.updated',order:'desc',limit:'1'}))[0]?.createdAt ?? 0;
      },
      agent: (name:string) => read<{id:string;name:string;mode?:string;modelId:string;memoryContextMode?:string}>(`/api/agents/${encodeURIComponent(name)}`),
      async modelReference(modelId:string) {
        const models = nativeModels((await read<{id:string;provider:string;modelName:string;enabled:boolean}[]>('/api/models')) ?? []);
        return models.find(m => m.id === modelId || m.reference === modelId)?.reference ?? null;
      },
      /** The agent's provider keys, or this process's when the agent has none; never other secrets. */
      async modelEnv(agentName:string, model:string) {
        const {required,keys} = providerEnvKeys(model);
        const env = await agentModelEnv(agentName, serviceToken, model).catch(() => ({} as Record<string,string|undefined>));
        if (required.every(key => env[key])) return Object.fromEntries(keys.filter(key => env[key]).map(key => [key,env[key]]));
        if (required.every(key => process.env[key])) return Object.fromEntries(keys.filter(key => process.env[key]).map(key => [key,process.env[key]]));
        throw Error('Agent provider credentials are unavailable');
      },
      async subscribed(agentName:string, channelId:string) {
        const channels = (await read<ActivityChannel[]>('/api/channels?includeArchived=1')) ?? [];
        const channel = channels.find(item => item.id === channelId);
        return Boolean(channel && !channel.archivedAt && channel.participants.some(p => p.subscriberType === 'AGENT' && p.subscriberId === agentName));
      },
      /** The latest boundary, found the same way the engine runner finds it. */
      async boundary(agentName:string, channelId:string) {
        const latest = (await events({channelId,typePrefix:'agent.context.',source:`agent:${agentName}`,order:'desc',limit:'10'}))
          .filter(event => event.type === 'agent.context.compacted' || event.type === 'agent.context.cleared')
          .sort((a,b) => b.createdAt - a.createdAt)[0];
        if (!latest) return null;
        const payload = (latest.payload ?? {}) as {cutoffAt?:unknown;summary?:unknown};
        const cutoffAt = latest.type === 'agent.context.compacted' && typeof payload.cutoffAt === 'number' ? Math.floor(payload.cutoffAt) : latest.createdAt;
        const summary = latest.type === 'agent.context.compacted' && typeof payload.summary === 'string' ? payload.summary.trim() : '';
        return {eventId:latest.id, cutoffAt, ...(summary ? {summary} : {})};
      },
      /** Chat events after a time, oldest first, without the event types the runner leaves out of history. */
      async channelEvents(channelId:string, afterExclusive:number|undefined, excludeTypePrefix:string[], {pageSize=500,maxPages=10}={}) {
        const all:CompactionEvent[] = [];
        let after = afterExclusive;
        for (let pageNumber = 0; pageNumber < maxPages; pageNumber++) {
          const page = await events({channelId,order:'asc',limit:String(pageSize),excludeTypePrefix,...(after !== undefined ? {after:String(after)} : {})});
          for (const event of page) {
            // Listings cut large payloads; read those events in full.
            all.push(event.payloadTruncated ? (await read<CompactionEvent>(`/api/events/${encodeURIComponent(event.id)}`)) ?? event : event);
          }
          if (page.length < pageSize) return {events:all, truncated:false};
          // Events sharing the last timestamp may continue on the next page; stop before them.
          const last = page.at(-1)!.createdAt;
          if (page[0]!.createdAt === last) return {events:all, truncated:true};
          while (all.at(-1)?.createdAt === last) all.pop();
          after = all.at(-1)!.createdAt;
        }
        return {events:all, truncated:true};
      },
      async compact(agentName:string, body:{channelId:string;summary:string;cutoffAt:number;cutoffEventId:string;reason:string;idempotencyKey:string}) {
        const response = await request(`/api/agents/${encodeURIComponent(agentName)}/context/compact`,{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(body)});
        if (response.status === 409) return 'stale' as const;
        // Not subscribed, not allowed or invalid: retrying would only repeat the summary.
        if ([400,403,404].includes(response.status)) return 'rejected' as const;
        if (!response.ok) throw Error(`Engine rejected the compaction (${response.status})`);
        return 'compacted' as const;
      },
    };
  }
  /** Service access for Nest's reply nudge: turn completions, the chat around them, and one targeted note. */
  function replyNudges(serviceToken: string) {
    if (!serviceToken) throw Error('Reply nudges are not configured');
    const {headers, read, events} = serviceReads(serviceToken);
    const completed = 'agent.turn.completed';
    return {
      /** Turn completions after a time, oldest first. */
      turnCompletions: (after:number, limit=200) => events({type:completed,after:String(after),order:'asc',limit:String(limit)}),
      async latestTurnCompletionAt() {
        return (await events({type:completed,order:'desc',limit:'1'}))[0]?.createdAt ?? 0;
      },
      event: (id:string) => read<CompactionEvent & {parentEventId?:string}>(`/api/events/${encodeURIComponent(id)}`),
      /** Agents in an open chat; none when the chat is gone or archived. */
      async channelAgents(channelId:string) {
        const channel = ((await read<ActivityChannel[]>('/api/channels?includeArchived=1')) ?? []).find(item => item.id === channelId);
        if (!channel || channel.archivedAt) return [];
        return channel.participants.filter(p => p.subscriberType === 'AGENT').map(p => p.subscriberId);
      },
      /** Whether the agent called a tool in the chat between two times (both exclusive). */
      async usedTools(channelId:string, agentName:string, afterExclusive:number, beforeExclusive:number) {
        return (await events({channelId,typePrefix:'tool.',source:`agent:${agentName}`,after:String(afterExclusive),before:String(beforeExclusive),limit:'1'})).length > 0;
      },
      /** Messages posted in a chat after a time, oldest first. */
      messagesAfter: (channelId:string, afterExclusive:number) => events({channelId,type:'message.created',after:String(afterExclusive),order:'asc',limit:'200'}),
      /** Posts the note at most once per request; the engine answers a repeated key with the first event. */
      async postNudge(input:{agentName:string;channelId:string;triggerEventId:string;requestedFor:string;text:string}) {
        const response = await request('/api/events',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({
          type:'message.created', source:'system:nest', channelId:input.channelId, parentEventId:input.triggerEventId,
          idempotencyKey:`nest-reply-nudge:${input.agentName}:${input.triggerEventId}`,
          payload:{text:input.text, targetAgentName:input.agentName, nestReplyNudge:{triggerEventId:input.triggerEventId, requestedFor:input.requestedFor}},
        })});
        if (response.status === 201) return 'posted' as const;
        if (response.ok || response.status === 409) return 'duplicate' as const;
        throw Error(`Engine rejected the reply nudge (${response.status})`);
      },
    };
  }
  return { request, service, currentHuman, isOwner, humanJson, humanRequest, schedules, nativeModels, nativeModelReference, agentModelEnv, connectionContext, assistantDirectory, agentManagement, connectionActivity, contextCompaction, replyNudges, projectNamingEnv, projectNamingContext, baseUrl: base.origin };
}
export type OrgOpsClient = ReturnType<typeof createOrgOpsClient>;
export type ActivityChannel = {id:string;archivedAt?:number|null;participants:{subscriberType:string;subscriberId:string}[]};

export type ManagedEngineAgent = {enabledSkills?:string[];alwaysPreloadedSkills?:string[];additionalSkillRoots?:string[];agentRole?:'STANDARD'|'SYSTEM';id:string;name:string;mode:string;ownerHumanId:string|null;visibility:string;assignedRunnerId:string|null;workspacePath:string;modelId:string;description:string;systemInstructions:string;allowOutsideWorkspace:boolean;allowOwnerHumanSecrets:boolean};
export type CompactionEvent = {id:string;type:string;source:string;channelId?:string;createdAt:number;payload:unknown;payloadTruncated?:boolean};
export type ContextCompactionEngine = ReturnType<OrgOpsClient['contextCompaction']>;
export type ReplyNudgeEngine = ReturnType<OrgOpsClient['replyNudges']>;
