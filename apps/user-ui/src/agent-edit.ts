// Who may edit an agent's settings, and where those settings live. Team agents are editable by their team; a private
// agent only by its owner (others see its settings read-only).
import type {Agent} from './types';

export const canEditAgent = (agent: Pick<Agent, 'visibility' | 'ownerHumanId'> | undefined | null, userId: string | null | undefined) =>
  Boolean(agent && (agent.visibility !== 'PRIVATE' || Boolean(userId && agent.ownerHumanId === userId)));

export const agentSettingsHref = (name: string) => `/?view=agents&agent=${encodeURIComponent(name)}&tab=settings`;
