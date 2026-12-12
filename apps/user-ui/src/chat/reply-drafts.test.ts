import {describe, expect, it} from 'vitest';
import {
  REPLY_DRAFT_PREPARING, REPLY_DRAFT_STALE_MS, applyReplyDraft, clearReplyDraftsForEvent, isReplyDraftEvent,
  pruneStaleReplyDrafts, replyDraftDisplayText, replyDraftEvents, visibleReplyDrafts, type ReplyDrafts,
} from './reply-drafts';
import {buildTimeline, upsertEvents} from './timeline';
import type {EventRow} from '../types';

const textOf = (drafts: ReplyDrafts, channel: string | null) => visibleReplyDrafts(drafts, channel).map(draft => draft.text);

const draft = (seq: number, text: string, extra: Record<string, unknown> = {}) =>
  ({draftId: 'd1', agentName: 'NikIPA', channelId: 'c1', triggerEventId: 't1', attempt: 1, seq, text, state: 'streaming', ...extra});

describe('reply drafts', () => {
  it('keeps the newest snapshot and ignores stale, malformed or post-discard updates', () => {
    let drafts: ReplyDrafts = {};
    drafts = applyReplyDraft(drafts, draft(2, 'Hello wor'), 10);
    expect(applyReplyDraft(drafts, draft(1, 'Hel'), 11)).toBe(drafts);
    expect(applyReplyDraft(drafts, {draftId: 'd1'}, 11)).toBe(drafts);
    drafts = applyReplyDraft(drafts, draft(3, 'Hello world'), 12);
    expect(textOf(drafts, 'c1')).toEqual(['Hello world']);
    drafts = applyReplyDraft(drafts, draft(4, '', {state: 'discarded'}), 13);
    expect(applyReplyDraft(drafts, draft(5, 'revived?'), 14)).toBe(drafts);
    expect(textOf(drafts, 'c1')).toEqual([]);
  });

  it('shows drafts only for their channel', () => {
    const drafts = applyReplyDraft({}, draft(1, 'Hi'), 1);
    expect(textOf(drafts, 'other')).toEqual([]);
    expect(textOf(drafts, null)).toEqual([]);
  });

  it('clears when the stored reply, another reply from the agent, or the turn end arrives', () => {
    const drafts = applyReplyDraft({}, draft(1, 'Hi'), 1);
    expect(clearReplyDraftsForEvent(drafts, {id: 'd1', type: 'message.created', source: 'agent:NikIPA', channelId: 'c1'})).toEqual({});
    expect(clearReplyDraftsForEvent(drafts, {id: 'x', type: 'message.created', source: 'agent:NikIPA', channelId: 'c1'})).toEqual({});
    expect(clearReplyDraftsForEvent(drafts, {type: 'agent.turn.failed', source: 'agent:NikIPA', channelId: 'c1', payload: {triggerEventId: 't1'}})).toEqual({});
    // A person's message, another agent's turn or another channel leave it in place.
    expect(clearReplyDraftsForEvent(drafts, {id: 'h', type: 'message.created', source: 'human:admin', channelId: 'c1'})).toBe(drafts);
    expect(clearReplyDraftsForEvent(drafts, {type: 'agent.turn.completed', source: 'agent:Other', channelId: 'c1'})).toBe(drafts);
    expect(clearReplyDraftsForEvent(drafts, {type: 'agent.turn.completed', source: 'agent:NikIPA', channelId: 'c1', payload: {triggerEventId: 't2'}})).toBe(drafts);
  });

  it('drops drafts that stopped updating', () => {
    const drafts = applyReplyDraft({}, draft(1, 'Hi'), 1_000);
    expect(pruneStaleReplyDrafts(drafts, 1_000 + REPLY_DRAFT_STALE_MS - 1)).toBe(drafts);
    expect(pruneStaleReplyDrafts(drafts, 1_000 + REPLY_DRAFT_STALE_MS)).toEqual({});
  });

  it('renders only finished, non-interactive markdown while the reply is written', () => {
    expect(replyDraftDisplayText('Plain **text**')).toBe('Plain **text**');
    expect(replyDraftDisplayText('Code:\n```ts\nconst a = 1;\n```')).toBe('Code:\n```ts\nconst a = 1;\n```');
    expect(replyDraftDisplayText('Code:\n```ts\nconst a')).toBe(`Code:\n\n${REPLY_DRAFT_PREPARING}`);
    expect(replyDraftDisplayText('Chart:\n```json-render\n{"root":"a"}\n```\nDone')).toBe(`Chart:\n${REPLY_DRAFT_PREPARING}\nDone`);
    expect(replyDraftDisplayText('Key: <orgops-secret-input key="K" label="Key"></orgops-secret-input> ok')).toBe(`Key: ${REPLY_DRAFT_PREPARING} ok`);
    expect(replyDraftDisplayText('Key: <nest-secret-input key="K"')).toBe(`Key: ${REPLY_DRAFT_PREPARING}`);
    expect(replyDraftDisplayText('Token <sensitive>abc</sensitive> and <orgops-sensitive>12')).toBe('Token ••• and •••');
    expect(replyDraftDisplayText('Almost <orgops-sec')).toBe('Almost ');
    expect(replyDraftDisplayText('a <b> c')).toBe('a <b> c');
  });

  it('becomes the message it will be stored as, so the stored reply replaces it in place', () => {
    const question: EventRow = {id: 't1', type: 'message.created', source: 'human:ann', channelId: 'c1', createdAt: 5_000, payload: {text: 'Plan?'}};
    // A person's message sent while the reply streams; the stored reply still lands after it.
    const late: EventRow = {id: 'h2', type: 'message.created', source: 'human:ann', channelId: 'c1', createdAt: 9_000, payload: {text: 'Also…'}};
    const drafts = visibleReplyDrafts(applyReplyDraft({}, draft(3, 'Step **one**'), 8_000), 'c1');
    const synthetic = replyDraftEvents(drafts, [question, late], 'c1');
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0]).toMatchObject({id: 'd1', type: 'message.created', source: 'agent:NikIPA', parentEventId: 't1', payload: {text: 'Step **one**'}});
    expect(isReplyDraftEvent(synthetic[0]!)).toBe(true);
    expect(synthetic[0]!.createdAt).toBeGreaterThan(9_000);

    const options = {currentUsername: 'ann'};
    const streaming = buildTimeline(upsertEvents([question, late], synthetic), options);
    const stored: EventRow = {id: 'd1', type: 'message.created', source: 'agent:NikIPA', channelId: 'c1', createdAt: 9_500, parentEventId: 't1', payload: {text: 'Step **one**'}};
    const settled = buildTimeline([question, late, stored], options, streaming);
    expect(streaming.map(item => item.id)).toEqual(['t1', 'h2', 'd1']);
    expect(settled.map(item => item.id)).toEqual(['t1', 'h2', 'd1']);
    // Once the message is loaded the draft is no longer added.
    expect(replyDraftEvents(drafts, [question, late, stored], 'c1')).toEqual([]);
  });

  it('shows interactive blocks as a placeholder in the draft message', () => {
    const drafts = visibleReplyDrafts(applyReplyDraft({}, draft(1, 'Chart:\n```json-render\n{"root"'), 1), 'c1');
    expect(replyDraftEvents(drafts, [], 'c1')[0]!.payload).toEqual({text: `Chart:\n\n${REPLY_DRAFT_PREPARING}`});
  });
});
