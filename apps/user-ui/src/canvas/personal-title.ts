// A board card carries the engine's channel name as its title; the member's agent chat (`nest-personal-<uuid>`) is shown as its agent.
import type {CanvasBoard, Project} from '@nest/schemas';
import {personalChatAgentName} from '../channel-labels';
import type {Channel} from '../types';
import {cardTitle} from './Card';

/**
 * The board with each personal agent chat's card titled by its agent (the member's own `personalAgent` when it is in the
 * chat). The same board object when nothing changes.
 */
export function withPersonalChatTitles(board: CanvasBoard, channels: readonly Channel[], personalAgent?: string | null): CanvasBoard {
  const names = new Map<string, string>();
  for (const channel of channels) {
    const agent = personalChatAgentName(channel, personalAgent);
    if (agent) names.set(channel.id, agent);
  }
  if (!names.size) return board;
  let changed = false;
  const cards = board.cards.map(card => {
    const agent = card.access === 'open' ? names.get(card.channelId) : undefined;
    if (!agent || card.access !== 'open' || card.title === agent) return card;
    changed = true;
    return {...card, title: agent};
  });
  return changed ? {...board, cards} : board;
}

/**
 * The parent chat's title for the fork toast. The board snapshot still holds a personal agent chat's engine name, so its
 * card is titled through withPersonalChatTitles first; then a loose chat's title, a project's name, the channel's name.
 */
export function forkParentTitle(parentChannelId: string, {board, channels, candidates, projects, personalAgent}: {
  board: CanvasBoard | null | undefined; channels: readonly Channel[]; candidates: readonly {channelId: string; title: string}[];
  projects: readonly Pick<Project, 'channelId' | 'name'>[]; personalAgent?: string | null;
}): string {
  const channel = channels.find(candidate => candidate.id === parentChannelId);
  const titled = board ? withPersonalChatTitles(board, channel ? [channel] : [], personalAgent) : null;
  const card = titled?.cards.find(candidate => candidate.channelId === parentChannelId);
  return (card?.access === 'open' ? cardTitle(card) : null)
    ?? candidates.find(chat => chat.channelId === parentChannelId)?.title
    ?? projects.find(project => project.channelId === parentChannelId)?.name
    ?? (channel ? personalChatAgentName(channel, personalAgent) ?? channel.name : undefined)
    ?? 'this chat';
}
