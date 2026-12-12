import {apiFetch, getApiHeaders} from './api';

export type PlainChatInput = {
  name: string; userId: string; agents: string[]; humans: string[];
  description?: string; visibility?: 'PRIVATE' | 'PUBLIC';
  fetcher?: typeof apiFetch;
};

/** "Chat with <first agent> <n>", or "Chat with <first person>" when only people are picked. */
export function plainChatName({agents, humans, existing}: {agents: string[]; humans: string[]; existing: number}): string {
  if (agents.length) return `Chat with ${agents[0]} ${existing + 1}`;
  return humans[0] ? `Chat with ${humans[0]}` : 'New chat';
}

/**
 * Creates a private chat and adds the person, any other people and the agents. If anyone cannot be added the empty
 * chat is deleted again, so a retry never leaves a duplicate behind.
 */
export async function createPlainChat(input: PlainChatInput): Promise<{channelId: string}> {
  const fetcher = input.fetcher ?? apiFetch;
  const created = await (await fetcher('/api/channels', {
    method: 'POST', headers: getApiHeaders(),
    body: JSON.stringify({name: input.name, description: input.description || undefined, visibility: input.visibility ?? 'PRIVATE'}),
  })).json() as {id: string};
  const path = `/api/channels/${encodeURIComponent(created.id)}/subscribe`;
  const subscribe = (subscriberType: 'HUMAN' | 'AGENT', subscriberId: string) =>
    fetcher(path, {method: 'POST', headers: getApiHeaders(), body: JSON.stringify({subscriberType, subscriberId})});
  const people = [input.userId, ...input.humans.filter(human => human !== input.userId)].filter(Boolean);
  const results = await Promise.allSettled([
    ...people.map(human => subscribe('HUMAN', human)),
    ...input.agents.map(agent => subscribe('AGENT', agent)),
  ]);
  if (results.some(result => result.status === 'rejected')) {
    try { await fetcher(`/api/channels/${encodeURIComponent(created.id)}`, {method: 'DELETE'}); }
    catch { throw new Error('The chat was created, but participants could not be added. Use Settings to finish setup.'); }
    throw new Error('Could not add everyone to the chat. Nothing was created.');
  }
  return {channelId: created.id};
}
