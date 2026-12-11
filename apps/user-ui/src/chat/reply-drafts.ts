// Live reply drafts: the engine relays an agent's reply while the model writes it as a
// transient `reply_draft` WebSocket message on the channel topic. Drafts are never stored;
// the final message.created (whose id equals the draft id for the drafted reply) replaces them.
import type {EventRow} from '../types';

export type ReplyDraft = {
  draftId: string;
  agentName: string;
  channelId: string;
  triggerEventId: string;
  seq: number;
  text: string;
  state: 'streaming' | 'discarded';
  receivedAt: number;
};

export type ReplyDrafts = Readonly<Record<string, ReplyDraft>>;

/** A draft whose turn never reported back (lost socket, crashed runner) disappears after this. */
export const REPLY_DRAFT_STALE_MS = 30_000;
export const REPLY_DRAFT_PREPARING = '_preparing…_';

type EventLike = {id?: string; type?: string; source?: string; channelId?: string; payload?: unknown};

function parseReplyDraft(data: unknown): Omit<ReplyDraft, 'receivedAt'> | null {
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  const state = record.state === 'streaming' || record.state === 'discarded' ? record.state : null;
  if (typeof record.draftId !== 'string' || typeof record.agentName !== 'string' || typeof record.channelId !== 'string' ||
    typeof record.triggerEventId !== 'string' || typeof record.seq !== 'number' || typeof record.text !== 'string' || !state) return null;
  return {draftId: record.draftId, agentName: record.agentName, channelId: record.channelId,
    triggerEventId: record.triggerEventId, seq: record.seq, text: record.text, state};
}

/** Keeps the highest seq per draft; a discarded draft stays as a tombstone until pruned, so late snapshots can't revive it. */
export function applyReplyDraft(drafts: ReplyDrafts, data: unknown, now: number): ReplyDrafts {
  const draft = parseReplyDraft(data);
  if (!draft) return drafts;
  const existing = drafts[draft.draftId];
  if (existing && (existing.seq >= draft.seq || existing.state === 'discarded')) return drafts;
  return {...drafts, [draft.draftId]: {...draft, receivedAt: now}};
}

const agentOf = (source?: string) => source?.startsWith('agent:') ? source.slice(6) : '';

/** Drops the drafts an event settles: the stored reply, any reply from that agent there, or the turn ending. */
export function clearReplyDraftsForEvent(drafts: ReplyDrafts, event: EventLike): ReplyDrafts {
  const agent = agentOf(event.source);
  const payload = event.payload && typeof event.payload === 'object' ? event.payload as Record<string, unknown> : {};
  const trigger = typeof payload.triggerEventId === 'string' ? payload.triggerEventId : '';
  let next: Record<string, ReplyDraft> | null = null;
  for (const draft of Object.values(drafts)) {
    const settled = event.type === 'message.created'
      ? draft.draftId === event.id || (Boolean(agent) && draft.agentName === agent && draft.channelId === event.channelId)
      : (event.type === 'agent.turn.completed' || event.type === 'agent.turn.failed') &&
        draft.agentName === agent && draft.channelId === event.channelId && (!trigger || draft.triggerEventId === trigger);
    if (!settled) continue;
    next ??= {...drafts};
    delete next[draft.draftId];
  }
  return next ?? drafts;
}

export function pruneStaleReplyDrafts(drafts: ReplyDrafts, now: number): ReplyDrafts {
  let next: Record<string, ReplyDraft> | null = null;
  for (const draft of Object.values(drafts)) {
    if (now - draft.receivedAt < REPLY_DRAFT_STALE_MS) continue;
    next ??= {...drafts};
    delete next[draft.draftId];
  }
  return next ?? drafts;
}

export type VisibleReplyDraft = {draftId: string; agentName: string; triggerEventId: string; text: string; updatedAt: number};

/** The newest streaming draft per agent in a channel, oldest first. */
export function visibleReplyDrafts(drafts: ReplyDrafts, channelId: string | null): VisibleReplyDraft[] {
  const byAgent = new Map<string, ReplyDraft>();
  if (!channelId) return [];
  for (const draft of Object.values(drafts)) {
    if (draft.channelId !== channelId || draft.state !== 'streaming' || !draft.text.trim()) continue;
    const current = byAgent.get(draft.agentName);
    if (!current || current.receivedAt <= draft.receivedAt) byAgent.set(draft.agentName, draft);
  }
  return [...byAgent.values()]
    .sort((left, right) => left.receivedAt - right.receivedAt)
    .map(draft => ({draftId: draft.draftId, agentName: draft.agentName, triggerEventId: draft.triggerEventId, text: draft.text, updatedAt: draft.receivedAt}));
}

/**
 * Each live draft as the message it will become: same id, author and parent as the stored
 * reply, so the thread renders it in place and the stored message replaces it without a
 * remount. The stored reply is the channel's newest message, so a draft always sorts last,
 * whatever the client clock says. A draft whose message is already loaded is skipped.
 */
export function replyDraftEvents(drafts: readonly VisibleReplyDraft[], events: readonly EventRow[], channelId: string): EventRow[] {
  const loaded = new Set(events.map(event => event.id));
  let latest = 0;
  for (const event of events) latest = Math.max(latest, event.deliverAt ?? event.createdAt ?? 0);
  return drafts.filter(draft => !loaded.has(draft.draftId)).map((draft, index) => ({
    id: draft.draftId,
    type: 'message.created',
    source: `agent:${draft.agentName}`,
    channelId,
    createdAt: Math.max(draft.updatedAt, latest + 1 + index),
    status: REPLY_DRAFT_STATUS,
    parentEventId: draft.triggerEventId,
    payload: {text: replyDraftDisplayText(draft.text)},
  }));
}

/** Marks a synthetic draft message; the engine never stores this status. */
export const REPLY_DRAFT_STATUS = 'DRAFT';
export const isReplyDraftEvent = (event: EventRow) => event.status === REPLY_DRAFT_STATUS;

const FENCE_LINE = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*([^\n`]*)$/;

/**
 * Markdown that is safe to show while it is still being written. json-render blocks and
 * secret forms act for the agent, so they only render from the stored message: here they,
 * and any unterminated fence or tag, become a short placeholder. Sensitive spans are masked.
 */
export function replyDraftDisplayText(text: string): string {
  const out: string[] = [];
  let fence: {marker: string; jsonRender: boolean; lines: string[]} | null = null;
  for (const line of text.split('\n')) {
    const match = line.match(FENCE_LINE);
    if (!fence) {
      if (match) fence = {marker: match[1]!, jsonRender: /^json-render(?:\s|$)/i.test((match[2] ?? '').trim()), lines: [line]};
      else out.push(line);
      continue;
    }
    fence.lines.push(line);
    if (match && !(match[2] ?? '').trim() && match[1]![0] === fence.marker[0] && match[1]!.length >= fence.marker.length) {
      out.push(...(fence.jsonRender ? [REPLY_DRAFT_PREPARING] : fence.lines));
      fence = null;
    }
  }
  let body = out.join('\n');
  if (fence) body = `${body}${body ? '\n\n' : ''}${REPLY_DRAFT_PREPARING}`;
  const secretTag = '(?:orgops|nest)-secret-input';
  body = body.replace(new RegExp(`<${secretTag}\\b[\\s\\S]*?(?:\\/>|<\\/${secretTag}>)`, 'gi'), REPLY_DRAFT_PREPARING);
  body = body.replace(new RegExp(`<${secretTag}\\b[\\s\\S]*$`, 'i'), REPLY_DRAFT_PREPARING);
  body = body.replace(/<(orgops-sensitive|sensitive)\b[^>]*>[\s\S]*?<\/\1>/gi, '•••');
  body = body.replace(/<(?:orgops-sensitive|sensitive)\b[\s\S]*$/i, '•••');
  // A trailing partial tag ("<nest-sec") may still become one of the above.
  return body.replace(/<[a-z-]*$/i, partial =>
    ['<orgops-secret-input', '<nest-secret-input', '<orgops-sensitive', '<sensitive'].some(tag => tag.startsWith(partial.toLowerCase())) ? '' : partial);
}
