import type {BoardCard} from '@nest/schemas';

/**
 * Chat ids the chat list (`channels`) does not hold yet but should: an open card on the board, or the requested chat.
 * A locked card is never the person's to read, and an id already asked for stays out (an unreadable chat is legitimately unlisted).
 */
export function unlistedChatIds({cards, channelIds, chatChannelId, asked}: {
  cards: readonly Pick<BoardCard, 'access' | 'channelId'>[] | undefined;
  channelIds: ReadonlySet<string>;
  chatChannelId: string | null;
  asked: ReadonlySet<string>;
}): string[] {
  const wanted = new Set<string>();
  for (const card of cards ?? []) if (card.access === 'open') wanted.add(card.channelId);
  if (chatChannelId) wanted.add(chatChannelId);
  return [...wanted].filter(id => !channelIds.has(id) && !asked.has(id));
}
