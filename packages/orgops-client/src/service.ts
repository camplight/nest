import type {ManagedEngineAgent} from './index';

/** A non-2xx engine answer to a service request. Callers branch on `status`; the body is never logged. */
export class EngineError extends Error {
  /**
   * The engine's own reason for a 400, kept off the message (which reaches logs) and non-enumerable, so printing the
   * error (`util.inspect`, `console.log`) never shows engine text, which can quote what was sent.
   */
  declare readonly refusal?: string;
  constructor(readonly status: number, path: string, refusal?: string) {
    super(`Engine request failed (${status}) for ${path.split('?')[0]}`);
    this.name = 'EngineError';
    Object.defineProperty(this, 'refusal', {value: refusal, enumerable: false});
  }
}

/** The EngineError for a failed response, reading the engine's `error` reason from a 400; the body is consumed. */
export async function engineError(response: Response, path: string): Promise<EngineError> {
  if (response.status !== 400) {
    await response.body?.cancel().catch(() => undefined);
    return new EngineError(response.status, path);
  }
  const body = await response.json().catch(() => null) as {error?: unknown} | null;
  return new EngineError(400, path, typeof body?.error === 'string' ? body.error : undefined);
}

/** The engine could not be reached at all: a network failure, a timeout or an aborted request. */
export class EngineUnreachableError extends Error {
  constructor(path: string) {
    super(`Engine unreachable for ${path.split('?')[0]}`);
    this.name = 'EngineUnreachableError';
  }
}

/** True only for an engine outage (unreachable, or a 5xx answer); a 4xx is a configuration or caller error. */
export const isEngineOutage = (error: unknown) =>
  error instanceof EngineUnreachableError || (error instanceof EngineError && error.status >= 500);

// fetch rejects with a TypeError for network failures, and with TimeoutError or AbortError for its signal.
const transportFailure = (error: unknown) =>
  error instanceof TypeError || (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'));

export type EngineEvent = {
  id: string; type: string; source: string; channelId?: string; parentEventId?: string;
  payload: Record<string, unknown>; status: string; deliverAt?: number; idempotencyKey?: string;
  createdAt: number; payloadTruncated?: boolean;
};
export type EngineChannel = {
  id: string; name: string; visibility: string; ownerHumanId: string | null; archivedAt?: number | null;
  participants: {subscriberType: string; subscriberId: string}[];
  /** Viewer shares (read-only access), listed with every chat. */
  shares?: {viewerType: string; viewerId: string}[];
};
export type ServiceAgent = Omit<ManagedEngineAgent, 'description'> & {desiredState: string; description: string | null};
export type ServicePost = {type: string; source: string; channelId: string; payload: Record<string, unknown>; idempotencyKey: string; deliverAt?: number};

/** An engine recurring schedule, as the engine's `/api/schedules` routes answer it (empty optionals are omitted). */
export type EngineSchedule = {
  id: string; name?: string; channelId: string; targetAgentName: string; cronExpression: string; timezone: string;
  text: string; payload: Record<string, unknown>; status: 'ACTIVE' | 'PAUSED'; misfirePolicy: string;
  nextFireAt: number | null; lastOccurrenceAt?: number; lastError?: string;
  createdByType: 'HUMAN' | 'AGENT'; createdById?: string; version: number; createdAt: number; updatedAt: number;
};
export type EngineScheduleInput = {
  name?: string; channelId: string; targetAgentName: string; cronExpression: string; timezone: string; text: string;
  payload?: Record<string, unknown>; status?: 'ACTIVE' | 'PAUSED'; misfirePolicy?: 'FIRE_ONCE';
};
export type EngineSchedulePatch = Partial<EngineScheduleInput> & {version?: number};

type EngineRequest = (path: string, init?: RequestInit) => Promise<Response>;

/** Engine calls made as Nest's service identity, authenticated by the global runner token. */
export function serviceClient(request: EngineRequest, token: string) {
  if (!token) throw Error('The engine service token is not configured');
  const drop = (response: Response) => response.body?.cancel().catch(() => undefined);
  const headers = (extra: Record<string, string> = {}) => ({...extra, 'x-orgops-runner-token': token});
  async function call(path: string, init: RequestInit = {}, allow: number[] = []) {
    let response: Response;
    try {
      response = await request(path, {...init, headers: headers(init.headers as Record<string, string> | undefined)});
    } catch (error) {
      if (transportFailure(error)) throw new EngineUnreachableError(path);
      throw error;
    }
    if (!response.ok && !allow.includes(response.status)) throw await engineError(response, path);
    return response;
  }
  const json = (body: unknown): RequestInit => ({method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)});
  async function maybe<T>(path: string): Promise<T | null> {
    const response = await call(path, {}, [404]);
    if (response.status === 404) { await drop(response); return null; }
    return response.json() as Promise<T>;
  }
  const get = async <T>(path: string) => (await call(path)).json() as Promise<T>;
  const name = (value: string) => encodeURIComponent(value);
  return {
    agent: (agentName: string) => maybe<ServiceAgent>(`/api/agents/${name(agentName)}`),
    /**
     * Owner, visibility and other authority fields are accepted only from a SYSTEM-role agent, so `asAgent` names the
     * agent this one call is made as (`x-orgops-agent-name`); without it the runner token alone gets 403 for them.
     */
    createAgent: async (body: Record<string, unknown>, asAgent?: string) => {
      const init = json(body);
      if (asAgent) init.headers = {...init.headers as Record<string, string>, 'x-orgops-agent-name': asAgent};
      return (await call('/api/agents', init)).json() as Promise<{id: string}>;
    },
    stopAgent: async (agentName: string) => { await drop(await call(`/api/agents/${name(agentName)}/stop`, {method: 'POST'})); },
    subscribe: async (channelId: string, member: {subscriberType: 'AGENT' | 'HUMAN'; subscriberId: string}) => {
      await drop(await call(`/api/channels/${name(channelId)}/subscribe`, json(member)));
    },
    /** Takes a member out of a chat (a HUMAN by username). */
    unsubscribe: async (channelId: string, member: {subscriberType: 'AGENT' | 'HUMAN'; subscriberId: string}) => {
      await drop(await call(`/api/channels/${name(channelId)}/unsubscribe`, json(member)));
    },
    schedules: () => get<EngineSchedule[]>('/api/schedules'),
    patchSchedule: async (id: string, patch: EngineSchedulePatch) =>
      (await call(`/api/schedules/${name(id)}`, {...json(patch), method: 'PATCH'})).json() as Promise<EngineSchedule>,
    channels: () => get<EngineChannel[]>('/api/channels?includeArchived=1'),
    humans: () => get<{id: string; username: string; createdAt: number}[]>('/api/humans'),
    teams: () => get<{id: string; name: string}[]>('/api/teams'),
    teamMembers: (teamId: string) => get<{memberType: string; memberId: string}[]>(`/api/teams/${name(teamId)}/members`),
    runners: () => get<{id: string; online: boolean}[]>('/api/runners'),
    events: (query: Record<string, string>) => get<EngineEvent[]>(`/api/events?${new URLSearchParams(query)}`),
    event: (id: string) => maybe<EngineEvent>(`/api/events/${name(id)}`),
    /**
     * Acknowledges one receipt as the runner for `agentName` (`x-orgops-agent-name`): the engine marks a receipt
     * delivered only on this call, never on a read. A receipt already gone (404) counts as not acknowledged.
     */
    async ack(eventId: string, agentName: string) {
      const response = await call(`/api/events/${name(eventId)}/ack`, {method: 'POST', headers: {'x-orgops-agent-name': agentName}}, [404]);
      await drop(response);
      return response.status !== 404;
    },
    // 201 creates the event; 200 returns the one already stored under this idempotency key.
    post: async (input: ServicePost) => (await call('/api/events', json(input))).json() as Promise<EngineEvent>,
    // 409: the event is no longer a future scheduled event, so there is nothing left to cancel.
    async deleteEvent(id: string) {
      const response = await call(`/api/events/${name(id)}`, {method: 'DELETE'}, [409]);
      await drop(response);
      return response.status !== 409;
    },
    async upload(fileName: string, bytes: Uint8Array, mime: string) {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(bytes)], {type: mime}), fileName);
      const {id} = await (await call('/api/files', {method: 'POST', body: form})).json() as {id: string};
      return {fileId: id};
    },
    /** One named secret from an agent's engine secret context; null when unset. Never returns other secrets. */
    async agentSecret(agentName: string, key: string): Promise<string | null> {
      const env = await (await call('/api/secrets/env', {headers: {'x-orgops-agent-name': agentName}})).json() as Record<string, unknown>;
      const value = env[key];
      return typeof value === 'string' && value.length > 0 ? value : null;
    },
  };
}
export type ServiceClient = ReturnType<typeof serviceClient>;
