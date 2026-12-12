import {describe, expect, it} from 'vitest';
import {createPlainChat, plainChatName} from './plain-chat';

function recorder(failOn?: (path: string, body: string) => boolean) {
  const calls: Array<{path: string; method: string; body: string}> = [];
  const fetcher = (async (path: string, init?: RequestInit) => {
    const call = {path, method: init?.method ?? 'GET', body: String(init?.body ?? '')};
    calls.push(call);
    if (failOn?.(path, call.body)) throw new Error('nope');
    return new Response(JSON.stringify({id: 'c1'}), {status: 200});
  }) as unknown as typeof import('./api').apiFetch;
  return {calls, fetcher};
}

describe('createPlainChat', () => {
  it('creates, subscribes human then agents', async () => {
    const {calls, fetcher} = recorder();
    const result = await createPlainChat({name: 'Chat with Moss 1', userId: 'nik', agents: ['Moss', 'Pip'], humans: [], fetcher});
    expect(result).toEqual({channelId: 'c1'});
    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual(['POST /api/channels', 'POST /api/channels/c1/subscribe', 'POST /api/channels/c1/subscribe', 'POST /api/channels/c1/subscribe']);
    expect(JSON.parse(calls[0].body)).toEqual({name: 'Chat with Moss 1', visibility: 'PRIVATE'});
    expect(calls.slice(1).map(c => JSON.parse(c.body))).toEqual([
      {subscriberType: 'HUMAN', subscriberId: 'nik'}, {subscriberType: 'AGENT', subscriberId: 'Moss'}, {subscriberType: 'AGENT', subscriberId: 'Pip'},
    ]);
  });

  it('rolls back when a subscribe fails', async () => {
    const {calls, fetcher} = recorder((_p, body) => body.includes('Pip'));
    await expect(createPlainChat({name: 'x', userId: 'nik', agents: ['Moss', 'Pip'], humans: [], fetcher}))
      .rejects.toThrow('Could not add everyone to the chat. Nothing was created.');
    expect(calls.at(-1)).toMatchObject({method: 'DELETE', path: '/api/channels/c1'});
  });
});

describe('createPlainChat edge cases', () => {
  it('reports a chat left behind when the rollback fails', async () => {
    const {fetcher} = recorder((path, body) => body.includes('Pip') || path === '/api/channels/c1');
    await expect(createPlainChat({name: 'x', userId: 'nik', agents: ['Pip'], humans: [], fetcher}))
      .rejects.toThrow('The chat was created, but participants could not be added. Use Settings to finish setup.');
  });
  it('subscribes other people once and never the creator twice', async () => {
    const {calls, fetcher} = recorder();
    await createPlainChat({name: 'x', userId: 'nik', agents: ['Moss'], humans: ['ana', 'nik', 'bo'], fetcher});
    expect(calls.slice(1).map(c => JSON.parse(c.body).subscriberId)).toEqual(['nik', 'ana', 'bo', 'Moss']);
  });
});

describe('plainChatName', () => {
  it('names a chat after the first agent and the next number', () => {
    expect(plainChatName({agents: ['Moss', 'Pip'], humans: ['ana'], existing: 2})).toBe('Chat with Moss 3');
  });
  it('falls back to New chat with nobody picked', () => {
    expect(plainChatName({agents: [], humans: [], existing: 0})).toBe('New chat');
  });
  it('names a people-only chat after the first person', () => {
    expect(plainChatName({agents: [], humans: ['Ana', 'Bo'], existing: 4})).toBe('Chat with Ana');
  });
});
