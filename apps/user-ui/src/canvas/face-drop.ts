// A face dragged off a chat on the canvas (the mock's `part` drag): where it was released and what that does.
import type {BoardCard} from '@nest/schemas';
import {cardTitle} from './Card';
import {linkRelease} from './link-geometry';

/** What a dragged face is over: its own chat, another chat (open or not), empty canvas, or anything else (chrome). */
export type FaceRelease = {kind: 'own'} | {kind: 'card'; channelId: string} | {kind: 'empty'} | {kind: 'chrome'};
export type FaceDrop = {kind: 'keep'} | {kind: 'invite'; channelId: string} | {kind: 'remove'};

/**
 * Classifies a release from the element under the pointer, with the same hit-testing as a link release. `away` is
 * whether the pointer is past the dragged chat's margin: empty canvas right next to the chat still counts as its own.
 */
export function faceRelease(hit: Element | null, surface: Element | null, from: string, away: boolean): FaceRelease {
  if (!hit || !surface?.contains(hit)) return {kind: 'chrome'};
  const over = linkRelease(hit, surface, from, () => true);
  if (over?.kind === 'card') return over;
  if (over?.kind === 'empty') return away ? over : {kind: 'own'};
  return hit.closest('.canvas-card')?.getAttribute('data-channel-id') === from ? {kind: 'own'} : {kind: 'chrome'};
}

/** Own chat or chrome keeps the agent, another chat invites it there, empty canvas removes it. */
export function faceDropAction(from: string, release: FaceRelease): FaceDrop {
  if (release.kind === 'card' && release.channelId !== from) return {kind: 'invite', channelId: release.channelId};
  return release.kind === 'empty' ? {kind: 'remove'} : {kind: 'keep'};
}

export const removeLabel = (agent: string, card: BoardCard | undefined) => card ? `Remove ${agent} from "${cardTitle(card)}"` : `Remove ${agent}`;

/** The ghost's caption: the mock's dndLabel for a part. Over chrome there is none. */
export function faceLabel(agent: string, from: BoardCard | undefined, release: FaceRelease, over: BoardCard | undefined): string {
  switch (release.kind) {
    case 'own': return `Keep ${agent} here`;
    case 'card': return over ? `Also invite ${agent} to "${cardTitle(over)}"` : '';
    case 'empty': return removeLabel(agent, from);
    default: return '';
  }
}
