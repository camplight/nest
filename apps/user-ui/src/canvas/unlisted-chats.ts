import type {BoardCard} from '@nest/schemas';

/** What we knew when we asked for an id: the card's access and members (null: no open card), and when. */
export type Asked = {sig: string | null; at: number};
/** A reopened chat is asked for again at most this often. */
export const REOPEN_MS = 3000;

type CardLike = Pick<BoardCard, 'access' | 'channelId'> & {participants?: readonly {subscriberType: string; subscriberId: string}[]};

/** Access plus sorted participants: what changes when the person is added to a chat. */
export const cardSignature = (card: CardLike): string =>
  `${card.access}|${(card.participants ?? []).map(p => `${p.subscriberType}:${p.subscriberId}`).sort().join(',')}`;

/**
 * Chats the chat list (`channels`) does not hold yet but should, each with the signature to remember.
 * An open card is asked for once, then again only when its signature changes (the person was added).
 * `opened` is the chat just requested (clicked): asked for even if asked before, but at most once per REOPEN_MS.
 * Locked cards are never asked for; an unchanged, still-unlisted card never triggers again by itself.
 */
export function unlistedChats({cards, channelIds, opened, asked, now}: {
  cards: readonly CardLike[] | undefined;
  channelIds: ReadonlySet<string>;
  opened: string | null;
  asked: ReadonlyMap<string, Asked>;
  now: number;
}): {id: string; sig: string | null}[] {
  const wanted = new Map<string, string | null>();
  for (const card of cards ?? []) if (card.access === 'open') wanted.set(card.channelId, cardSignature(card));
  const out: {id: string; sig: string | null}[] = [];
  for (const [id, sig] of wanted) {
    if (channelIds.has(id)) continue;
    const before = asked.get(id);
    if (!before || before.sig !== sig || (id === opened && now - before.at >= REOPEN_MS)) out.push({id, sig});
  }
  if (opened && !wanted.has(opened) && !channelIds.has(opened)) {
    const before = asked.get(opened);
    if (!before || now - before.at >= REOPEN_MS) out.push({id: opened, sig: null});
  }
  return out;
}
