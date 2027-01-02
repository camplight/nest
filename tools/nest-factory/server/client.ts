import {EngineError, type OrgOpsClient, type EngineSchedule, type EngineScheduleInput} from '@nest/orgops-client';

/** A separate, loopback-only OrgOps instance. No human headers or remote gateway. */
export function factoryClient(client: OrgOpsClient, token: string) {
  const url = new URL(client.baseUrl);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw Error('Factory requires a loopback engine');
  const service = client.service(token);
  async function send<T>(path: string, body: unknown, method = 'POST') {
    const response = await client.request(path, {
      method,
      headers: {'x-orgops-runner-token': token, 'content-type': 'application/json'},
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new EngineError(response.status, path);
    }
    return response.json() as Promise<T>;
  }
  async function schedules(rooms: ReadonlyMap<string, string>) {
    const owned = [];
    for (const row of await service.schedules()) {
      if (rooms.get(row.targetAgentName) !== row.channelId) continue;
      const marker = row.payload.factory as {workflow?: unknown; revision?: unknown; source?: unknown} | undefined;
      if (
        typeof marker?.revision === 'string' &&
        typeof marker.workflow === 'string' &&
        typeof marker.source === 'string'
      )
        owned.push({...row, workflow: marker.workflow});
    }
    return owned;
  }
  return {
    service,
    schedules,
    /** Reconcile only the project’s local agents in this process's dedicated engine. */
    async ensureAgent(name: string, runnerId: string, workspacePath: string, channelId?: string) {
      const roomName = 'Factory · ' + name;
      const room = (await service.channels()).find(
        (c) => (channelId ? c.id === channelId : c.name === roomName) && !c.archivedAt
      );
      if (channelId && !room) throw Error('Factory chat is unavailable.');
      const {id} = room ?? (await send<{id: string}>('/api/channels', {name: roomName}));
      const agent = await service.agent(name);
      const desired = {
        assignedRunnerId: runnerId,
        workspacePath,
        mode: 'WRAPPED',
        modelId: 'wrapped:none',
        wrappedConfig: {
          kind: 'factory',
          harness: 'command',
          runtime: {
            command: 'exec "$FACTORY_NODE" --import "$FACTORY_TSX" "$FACTORY_AGENT"',
            env: {FACTORY_CHANNEL: id},
            parse: 'text',
            timeoutMs: 4 * 60 * 60 * 1000,
          },
        },
      };
      if (!agent) await service.createAgent({name, ...desired});
      else {
        const path = '/api/agents/' + encodeURIComponent(name);
        await send(path, desired, 'PATCH');
        if (agent.desiredState !== 'RUNNING') await send(path + '/start', {});
      }
      if (!room?.participants.some((p) => p.subscriberType === 'AGENT' && p.subscriberId === name)) {
        await service.subscribe(id, {subscriberType: 'AGENT', subscriberId: name});
      }
      return id;
    },
    async syncSchedules(rooms: ReadonlyMap<string, string>, desired: ReadonlyMap<string, EngineScheduleInput>) {
      const pending = new Map(desired);
      for (const old of await schedules(rooms)) {
        const input = pending.get(old.workflow);
        if (!input) {
          // Retired or duplicate factory schedule. Never touch another channel's jobs.
          await send('/api/schedules/' + encodeURIComponent(old.id), undefined, 'DELETE');
          continue;
        }
        pending.delete(old.workflow);
        const {cronExpression, timezone, ...rest} = input;
        const timingChanged = old.cronExpression !== cronExpression || old.timezone !== timezone;
        if (
          !timingChanged &&
          old.channelId === input.channelId &&
          old.targetAgentName === input.targetAgentName &&
          old.status === input.status &&
          old.name === input.name &&
          JSON.stringify(old.payload) === JSON.stringify(input.payload)
        )
          continue;
        // OrgOps recomputes nextFireAt whenever cron or zone is present, even if unchanged.
        await service.patchSchedule(old.id, {...(timingChanged ? input : rest), version: old.version});
      }
      for (const input of pending.values()) await send<EngineSchedule>('/api/schedules', input);
    },
  };
}
