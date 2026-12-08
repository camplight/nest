import { createHash } from 'node:crypto';

function readWrappedContext(env) {
  const agentName = env.ORGOPS_WRAPPED_AGENT_NAME || env.NEST_WRAPPED_AGENT_NAME;
  const channelId = env.ORGOPS_WRAPPED_CHANNEL_ID || env.NEST_WRAPPED_CHANNEL_ID;
  const triggerEventId = env.ORGOPS_WRAPPED_TRIGGER_EVENT_ID || env.NEST_WRAPPED_TRIGGER_EVENT_ID;
  const token = env.ORGOPS_RUNNER_TOKEN;
  if (!agentName || !channelId || !triggerEventId || !token) throw Error('Wrapped progress context missing');
  const origin = new URL(env.ORGOPS_API_URL || 'http://127.0.0.1:8788');
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw Error('Wrapped progress requires an engine HTTP origin');
  }
  return {agentName, channelId, triggerEventId, token, origin};
}

/** Only the trusted wrapper calls this adapter; its credential never reaches Codex. */
export function createWrappedProgressPublisher({env = process.env, fetchImpl = fetch, timeoutMs = 2500} = {}) {
  const {agentName, channelId, triggerEventId, token, origin} = readWrappedContext(env);
  return async ({id, text}) => {
    if (typeof id !== 'string' || !id || typeof text !== 'string' || !text.trim()) return;
    const identity = createHash('sha256').update(JSON.stringify([agentName, channelId, triggerEventId, id])).digest('hex');
    const body = JSON.stringify({
      type: 'agent.turn.phase', source: `agent:${agentName}`, channelId,
      parentEventId: triggerEventId, status: 'DELIVERED',
      idempotencyKey: `nest:codex-progress:${identity}`,
      payload: {phase: 'codex-progress', text: text.trim().slice(0, 1600), triggerEventId},
    });
    // A committed response can be lost. Retrying the same identity cannot duplicate it.
    for (let attempt = 0; attempt < 2; attempt++) {
      let response;
      try {
        response = await fetchImpl(new URL('/api/events', origin), {
          method: 'POST', redirect: 'error',
          headers: {'content-type': 'application/json', 'x-orgops-runner-token': token},
          body, signal: AbortSignal.timeout(timeoutMs),
        });
        // Do not log or retain an engine response body, which can contain private context.
        await response.body?.cancel();
      } catch {
        if (attempt === 0) continue;
        throw Error('Wrapped progress unavailable');
      }
      if (response.ok) return;
      if (response.status < 500 || attempt === 1) throw Error('Wrapped progress unavailable');
    }
  };
}

/** Read minimal trigger-event metadata so silent turns can verify unwrapped single agent messages. */
export function createWrappedTriggerEventReader({env = process.env, fetchImpl = fetch, timeoutMs = 2500} = {}) {
  const {channelId, triggerEventId, token, origin} = readWrappedContext(env);
  return async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      let response;
      try {
        response = await fetchImpl(new URL(`/api/events/${encodeURIComponent(triggerEventId)}`, origin), {
          method: 'GET', redirect: 'error',
          headers: {'x-orgops-runner-token': token},
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        if (attempt === 0) continue;
        throw Error('Wrapped trigger event unavailable');
      }
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status < 500 || attempt === 1) throw Error('Wrapped trigger event unavailable');
        continue;
      }
      let event;
      try { event = await response.json(); }
      catch {
        if (attempt === 0) continue;
        throw Error('Wrapped trigger event unavailable');
      }
      if (!event || typeof event !== 'object' || event.id !== triggerEventId || event.channelId !== channelId) {
        throw Error('Wrapped trigger event unavailable');
      }
      return {
        id: event.id,
        channelId: event.channelId,
        type: event.type,
        source: event.source,
        payload: event.payload,
        ...(event.payloadTruncated ? {payloadTruncated: true} : {}),
      };
    }
    throw Error('Wrapped trigger event unavailable');
  };
}
