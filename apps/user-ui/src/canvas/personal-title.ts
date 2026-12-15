// A board card carries the engine's channel name as its title; the member's agent chat (`nest-personal-<uuid>`) is shown as its agent.
import type {CanvasBoard} from '@nest/schemas';
import {personalChatAgentName} from '../channel-labels';
import type {Channel} from '../types';

/** The board with each personal agent chat's card titled by its agent. The same board object when nothing changes. */
export function withPersonalChatTitles(board: CanvasBoard, channels: readonly Channel[]): CanvasBoard {
  const names = new Map<string, string>();
  for (const channel of channels) {
    const agent = personalChatAgentName(channel);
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
