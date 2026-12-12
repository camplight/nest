// Canvas access opens its chats (user decision, 2026-12-10): everyone who can open a canvas joins every chat on it,
// whoever owns the chat. Nest adds people with its service identity (the engine runner token may manage any chat);
// without one it adds them only to the chats the sharer manages. A chat opens only while the person who placed it is in
// it (its owner or a member): seeing a chat (a viewer share, a team, a public chat) never lets a placer hand out
// membership, and a placer taken out of a chat stops opening it. Each join Nest makes is recorded as a grant, so
// someone who loses the canvas can be taken out of exactly those chats, when the person changing the sharing asks.
import type { OrgOpsClient } from '@nest/orgops-client';
import type { ProductDb } from '@nest/db';

type Chat = { id: string; ownerHumanId: string | null; archivedAt?: number | null; participants?: { subscriberType: string; subscriberId: string }[] };
type Person = { id: string; username: string };
type Engine = {
  chats(): Promise<Chat[]>; humans(): Promise<Person[]>;
  subscribe(channelId: string, username: string): Promise<boolean>;
  unsubscribe(channelId: string, username: string): Promise<boolean>;
  addAgent(channelId: string, agentName: string): Promise<boolean>;
};

export function createCanvasChatAccess({ store, orgops, token, log = (line: string) => console.warn(line) }: {
  store: ProductDb; orgops: OrgOpsClient; token?: string; log?: (line: string) => void;
}) {
  const service = token ? orgops.service(token) : null;
  /** As Nest's service identity, else as the person making the change (their own chats only). */
  function engine(as?: HeadersInit): Engine | null {
    if (service) return {
      chats: () => service.channels(),
      humans: () => service.humans(),
      subscribe: async (channelId, username) => { await service.subscribe(channelId, { subscriberType: 'HUMAN', subscriberId: username }); return true; },
      unsubscribe: async (channelId, username) => { await service.unsubscribe(channelId, { subscriberType: 'HUMAN', subscriberId: username }); return true; },
      addAgent: async (channelId, agentName) => { await service.subscribe(channelId, { subscriberType: 'AGENT', subscriberId: agentName }); return true; },
    };
    if (!as) return null;
    const member = (path: string, subscriberId: string, subscriberType = 'HUMAN') => orgops.humanRequest(path, as, 'POST', { subscriberType, subscriberId })
      .then(async response => { await response.body?.cancel().catch(() => undefined); return response.ok; });
    return {
      chats: () => orgops.humanJson<Chat[]>('/api/channels', as),
      humans: () => orgops.humanJson<Person[]>('/api/humans', as),
      subscribe: (channelId, username) => member(`/api/channels/${encodeURIComponent(channelId)}/subscribe`, username),
      unsubscribe: (channelId, username) => member(`/api/channels/${encodeURIComponent(channelId)}/unsubscribe`, username),
      addAgent: (channelId, agentName) => member(`/api/channels/${encodeURIComponent(channelId)}/subscribe`, agentName, 'AGENT'),
    };
  }
  const isIn = (chat: Chat, person: Person) => chat.ownerHumanId === person.id
    || (chat.participants ?? []).some(p => p.subscriberType.toUpperCase() === 'HUMAN' && p.subscriberId === person.username);

  /**
   * Adds the people to every chat on the canvas they are not in yet, when its placer is still in it. Each person and chat
   * is handled once: someone who left a chat, or was taken out, is not added back. Nothing reaches the engine when every
   * pair was handled. Best effort: a chat that fails is left as it was, to try again.
   */
  async function join(canvasId: string, humanIds: readonly string[], as?: HeadersInit): Promise<void> {
    const placers = new Map(store.canvases.cards(canvasId).map(card => [card.channelId, card.placedBy]));
    const chatIds = [...placers.keys()];
    const wanted = [...new Set(humanIds)];
    const handled = new Set(store.canvasAccess.grants(canvasId).map(row => `${row.humanId}\n${row.channelId}`));
    if (!wanted.some(id => chatIds.some(chatId => !handled.has(`${id}\n${chatId}`)))) return;
    const api = engine(as);
    if (!api) return;
    try {
      const [chats, humans] = await Promise.all([api.chats(), api.humans()]);
      const byId = new Map(chats.map(chat => [chat.id, chat]));
      const people = new Map(humans.map(h => [h.id, h]));
      for (const person of humans.filter(h => wanted.includes(h.id))) {
        for (const chatId of chatIds) {
          const chat = byId.get(chatId);
          if (!chat || chat.archivedAt || handled.has(`${person.id}\n${chatId}`)) continue;
          const placer = people.get(placers.get(chatId)!);
          if (!placer || !isIn(chat, placer)) continue;
          if (isIn(chat, person)) { store.canvasAccess.grant(canvasId, chatId, person.id, false); continue; }
          try {
            if (await api.subscribe(chatId, person.username)) store.canvasAccess.grant(canvasId, chatId, person.id, true);
          } catch (error) { log(`canvas ${canvasId}: could not add a person to chat ${chatId}: ${(error as Error).message}`); }
        }
      }
    } catch (error) { log(`canvas ${canvasId}: could not open its chats: ${(error as Error).message}`); }
  }

  /**
   * People who lost the canvas: with `remove`, they leave the chats this canvas added them to, unless another canvas
   * they can still open holds that chat. Their grants on this canvas go either way.
   */
  async function leave(canvasId: string, humanIds: readonly string[], remove: boolean, as?: HeadersInit): Promise<void> {
    const gone = new Set(humanIds);
    const rows = store.canvasAccess.grants(canvasId).filter(row => row.added && gone.has(row.humanId));
    const api = remove && rows.length ? engine(as) : null;
    if (api) {
      try {
        const names = new Map((await api.humans()).map(h => [h.id, h.username]));
        for (const row of rows) {
          const username = names.get(row.humanId);
          const elsewhere = store.canvasAccess.locate(row.channelId, row.humanId, false).open.some(open => open.id !== canvasId);
          if (!username || elsewhere) continue;
          try { await api.unsubscribe(row.channelId, username); } catch (error) { log(`canvas ${canvasId}: could not remove a person from chat ${row.channelId}: ${(error as Error).message}`); }
        }
      } catch (error) { log(`canvas ${canvasId}: could not close its chats: ${(error as Error).message}`); }
    }
    store.canvasAccess.dropGrants(canvasId, [...gone]);
  }

  /** People the canvas handled who can no longer open it. */
  function lost(canvasId: string): string[] {
    return [...new Set(store.canvasAccess.grants(canvasId).map(row => row.humanId))].filter(id => !store.canvases.get(canvasId, id));
  }
  /** People the canvas added to at least one chat (the Share dialog asks about them when they would lose it). */
  function joined(canvasId: string): string[] {
    return [...new Set(store.canvasAccess.grants(canvasId).filter(row => row.added).map(row => row.humanId))];
  }
  /**
   * Adds an agent to a chat for a canvas editor who is in it (the route checks that): the engine lets only the chat's
   * owner add members, so Nest does it with its service identity; without one, as the person (their own chats only).
   */
  async function addAgent(channelId: string, agentName: string, as?: HeadersInit): Promise<boolean> {
    const api = engine(as);
    if (!api) return false;
    try { return await api.addAgent(channelId, agentName); }
    catch (error) { log(`could not add an agent to chat ${channelId}: ${(error as Error).message}`); return false; }
  }
  return { join, leave, lost, joined, addAgent };
}
export type CanvasChatAccess = ReturnType<typeof createCanvasChatAccess>;
