// The invite step (the mockup's showInvite / confirmInvite): an agent dropped on a chat card asks for its job there
// before it is added. These are its pure parts: what stops it, what the agent will see, where the popover sits and the
// confirm order (add first; a non-empty job is then posted as the person, like a nudge).
import type {BoardCard,BoardLink,CanvasRole,SendMessage} from '@nest/schemas';

export const CANT_ADD = "You can't add people to this chat";
/** Nest has no per-agent suggestions, so every agent gets these. */
export const INVITE_SUGGESTIONS = ["Review what's here", 'Summarize where this stands', 'Take the next step'] as const;

/** An agent dropped on a chat card, and the client point (px) of the drop the popover opens at. */
export type InviteTarget = {channelId: string; agent: string; at: {x: number; y: number}};

/** The job as a message from the person: `@{agent} {job}`, mentioning and targeting the agent (as `nudgeMessage`). */
export function jobMessage(channelId: string, agent: string, job: string, id: string = crypto.randomUUID()): SendMessage {
  return {id, channelId, text: `@${agent} ${job.trim()}`, mentions: [{kind: 'AGENT', name: agent, start: 0, end: agent.length + 1}], attachments: [], targetAgentName: agent};
}

/**
 * Whether the person may add agents to a card's chat: the chat owner's rule (`manageable`), or a canvas editor who is in
 * the chat (its owner or a human member). Canvas access opens its chats, so editors add their agents through the
 * canvas (POST /api/canvases/:id/cards/:channelId/agents); removing agents stays with the chat's owner.
 */
export function canAddAgents({card, manageable, role, viewer, chat}: {
  card: BoardCard | undefined; manageable: boolean; role: CanvasRole | undefined; viewer: {id: string; username: string};
  chat: {ownerHumanId?: string | null; participants?: {subscriberType: string; subscriberId: string}[]} | undefined;
}): boolean {
  if (manageable) return true;
  if (!card || card.access !== 'open' || card.archived || !chat || (role !== 'owner' && role !== 'edit')) return false;
  return chat.ownerHumanId === viewer.id || (chat.participants ?? []).some(p => p.subscriberType.toUpperCase() === 'HUMAN' && p.subscriberId === viewer.username);
}

/** The toast that stops an invite instead of opening the popover, or null when it may open. */
export function inviteBlock(card: BoardCard | undefined, agent: string, canManage: boolean): string | null {
  if (!card || card.access !== 'open' || !canManage) return CANT_ADD;
  if (card.participants.some(p => p.subscriberType === 'AGENT' && p.subscriberId === agent)) return `${agent} is already in this chat`;
  return null;
}

/**
 * The titles (`titleOf`, the card's cardTitle) of the chats linked into `channelId` by links that are on (the mock's
 * `l.to === c.id && l.on`). The title is passed in so this module, which live.ts reads, stays free of the card component.
 */
export function linkedTitles(links: BoardLink[], cards: BoardCard[], channelId: string, titleOf: (card: BoardCard) => string): string[] {
  return links.filter(link => link.to === channelId && link.access === 'open' && link.on)
    .map(link => cards.find(card => card.channelId === link.from)).filter((card): card is BoardCard => Boolean(card)).map(titleOf);
}

/** The toast when the agent joined but posting its job failed. */
export const jobFailed = (agent: string) => `${agent} was added, but its job wasn't sent. Mention ${agent} in the chat to try again.`;

/** `It will see`: the chat's history, its area's context when it is in one, and each chat linked into it. */
export function inviteSees({areaTitle, linkedTitles}: {areaTitle: string | null; linkedTitles: string[]}): string[] {
  return ["This chat's history", ...(areaTitle ? [`${areaTitle} context`] : []), ...linkedTitles.map(title => `Linked: ${title}`)];
}

/**
 * The area whose context the agent will read: agents read only the chat's home area, so the card's position alone is
 * not enough. The title when the card's home is that area (and still available); otherwise null.
 */
export function inviteAreaTitle(card: BoardCard, areaTitle: string | null): string | null {
  return card.access === 'open' && card.home?.isHere && card.home.available !== false ? areaTitle : null;
}

type Box = {left: number; top: number; width: number; height: number};
export const INVITE_EDGE = 16, INVITE_RIGHT_OF = 18, INVITE_ABOVE = 60;
const EDGE = INVITE_EDGE, RIGHT_OF = INVITE_RIGHT_OF, ABOVE = INVITE_ABOVE;
/**
 * The mockup's showInvite placement inside `box` (the canvas body, under the top bar): 18 px right of and 60 px above
 * the drop, kept 16 px inside the box. Answers the popover's left and top within the box.
 */
export function invitePlace(at: {x: number; y: number}, box: Box, size: {width: number; height: number}): {left: number; top: number} {
  return {
    left: Math.max(EDGE, Math.min(box.width - size.width - EDGE, at.x - box.left + RIGHT_OF)),
    top: Math.max(EDGE, Math.min(box.height - size.height - EDGE, at.y - box.top - ABOVE)),
  };
}

export type InviteSteps = {
  /** The target card as the board has it now, and whether the person may manage it. */
  current(): {card: BoardCard | undefined; canManage: boolean};
  /** Adds the agent; true once the chat has it (for the person who confirmed). */
  add(channelId: string, agent: string): Promise<boolean>;
  post(message: SendMessage): Promise<unknown>;
};
/**
 * Confirm, checked again against the card as it is now: add the agent, then post a non-empty job. An agent that joined
 * meanwhile is not added again but still gets its job; a chat the person can no longer add to gets nothing ('blocked').
 * A failed add posts nothing; a blank job only adds.
 */
export async function inviteConfirm({current, add, post}: InviteSteps, {channelId, agent}: {channelId: string; agent: string}, job: string): Promise<'blocked' | 'failed' | 'added' | 'posted'> {
  const {card, canManage} = current();
  const present = card?.access === 'open' && card.participants.some(p => p.subscriberType === 'AGENT' && p.subscriberId === agent);
  if (!present && inviteBlock(card, agent, canManage)) return 'blocked';
  if (!present && !await add(channelId, agent)) return 'failed';
  if (!job.trim()) return 'added';
  await post(jobMessage(channelId, agent, job));
  return 'posted';
}
