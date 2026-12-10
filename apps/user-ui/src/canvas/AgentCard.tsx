// An agent's card from the chat's Setup line (the mock's #agentpop, its Defaults tab, read-only): who it is, its model,
// skills and where it runs, and who changes those. The engine keeps one set of settings per agent (no per-chat
// overrides), so the mock's "In this chat" tab has no counterpart. `Edit agent` opens the agent's settings in Agents,
// for an agent the person may edit (the same rule and link as the All agents picker).
import {useEffect,useRef,useState} from 'react';
import {agentSettingsHref,canEditAgent} from '../agent-edit';
import {AgentAvatar} from '../components/AgentAvatar';
import type {Agent} from '../types';
import {popStyle,usePopDismiss,usePopPlacement} from './HandoffPopover';
import {oneLine} from './pulse';

/** What the agent's settings add to the roster's row (GET /api/agents/{name}). */
export type AgentDetails = {enabledSkills?: string[]; assignedRunnerId?: string | null};
export type AgentDetailsState = AgentDetails | 'loading' | 'error';
const MANAGED = 'Managed by external runtime';

/** The engine's model id for an agent that runs in its own runtime (Codex, Claude Code): `wrapped:none`, `wrapped:acp`. */
const WRAPPED_MODEL = /^wrapped:/;
/** Whether the agent's model and skills belong to its own runtime, not to Nest. */
export const runsWrapped = (agent: Pick<Agent, 'mode' | 'modelId'>) => agent.mode === 'WRAPPED' || WRAPPED_MODEL.test(agent.modelId ?? '');

/** A model's short name for chips: no provider prefix (`openrouter:`) and no vendor path (`anthropic/`); none for a wrapped agent. */
export const shortModel = (modelId: string | null | undefined) => {
  if (WRAPPED_MODEL.test(modelId ?? '')) return '';
  const id = (modelId ?? '').trim().replace(/^(openrouter|openai-compatible):/, '');
  return id.slice(id.lastIndexOf('/') + 1);
};

export type AgentCardViewProps = {
  agent: Agent;
  humanId: string;
  /** Human id → display name, for `Owned by {owner}`. */
  owners: ReadonlyMap<string, string>;
  details: AgentDetailsState;
  /** Opens the agent's settings in the app; absent where the canvas has no Agents view to open. */
  onEdit?(name: string): void;
  onClose(): void;
  headingRef?: React.Ref<HTMLHeadingElement>;
};

/** Who changes the agent's defaults, in the mock's lk-sum words. */
function ownership(agent: Agent, humanId: string, owners: ReadonlyMap<string, string>) {
  if (humanId && agent.ownerHumanId === humanId) return `${agent.name} is yours. You change its defaults in Agents.`;
  const owner = agent.ownerHumanId ? owners.get(agent.ownerHumanId) : undefined;
  if (canEditAgent(agent, humanId)) return `${owner ? `${owner}'s team agent` : 'A team agent'}. You can change its defaults in Agents.`;
  return `Owned by ${owner ?? 'someone else'}. Only they change its defaults.`;
}

export function AgentCardView({agent, humanId, owners, details, onEdit, onClose, headingRef}: AgentCardViewProps) {
  const wrapped = runsWrapped(agent);
  const role = oneLine(agent.description);
  const pending = details === 'loading' ? 'Loading…' : details === 'error' ? 'Not available to you' : null;
  const skills = wrapped ? MANAGED : pending ?? (typeof details === 'object' && details.enabledSkills?.length ? details.enabledSkills : 'None enabled');
  const runner = pending ?? ((typeof details === 'object' && details.assignedRunnerId) || 'Unassigned');
  return <>
    <div className="iv-h">
      <AgentAvatar name={agent.name} size={44}/>
      <div><h2 ref={headingRef} tabIndex={-1}>{agent.name}</h2>{role ? <small>{role}</small> : null}</div>
    </div>
    <div className="iv-l">Model</div><div className="ag-v">{wrapped ? MANAGED : agent.modelId || 'Not configured'}</div>
    <div className="iv-l">Skills</div>
    {Array.isArray(skills) ? <div className="optrow">{skills.map(skill => <span key={skill} className="pick txt">{skill}</span>)}</div> : <div className="ag-v calm">{skills}</div>}
    <div className="iv-l">Runs on</div><div className="ag-v">{runner}</div>
    <div className="lk-sum">{ownership(agent, humanId, owners)}</div>
    <div className="iv-foot">
      {onEdit && canEditAgent(agent, humanId) ? <a className="btn" href={agentSettingsHref(agent.name)} style={{marginRight: 'auto'}} onClick={event => {
        // A plain left-click stays in the app; a new tab or window keeps the browser's own handling.
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onEdit(agent.name);
      }}>Edit agent</a> : null}
      <button type="button" className="btn pri" onClick={onClose}>Done</button>
    </div>
  </>;
}

export type AgentCardProps = Omit<AgentCardViewProps, 'details' | 'headingRef'> & {
  /** The chip it sits under (the mock's popAt r.left - 60, r.bottom + 8); focus returns there on close. */
  anchor: HTMLElement | null;
  load(name: string, signal: AbortSignal): Promise<AgentDetails>;
};

export function AgentCard({agent, anchor, load, onClose, ...view}: AgentCardProps) {
  const [details, setDetails] = useState<AgentDetailsState>('loading');
  const loadRef = useRef(load); loadRef.current = load;
  useEffect(() => {
    const controller = new AbortController();
    setDetails('loading');
    loadRef.current(agent.name, controller.signal).then(value => { if (!controller.signal.aborted) setDetails(value); },
      () => { if (!controller.signal.aborted) setDetails('error'); });
    return () => controller.abort();
  }, [agent.name]);

  // Focus moves to the heading; on close it returns to the chip, else to what was focused before.
  const ref = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const anchorRef = useRef(anchor); anchorRef.current = anchor;
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    heading.current?.focus({preventScroll: true});
    return () => { [anchorRef.current, previous].find(element => element?.isConnected)?.focus({preventScroll: true}); };
  }, []);
  const place = usePopPlacement(ref, anchor, 60, 8);
  usePopDismiss(ref, anchorRef, onClose);

  return <div ref={ref} role="dialog" aria-label={`Agent ${agent.name}`} className={`canvas-flow-pop agent-card${place ? ' is-placed' : ''}`} style={popStyle(place)}>
    <AgentCardView agent={agent} details={details} onClose={onClose} headingRef={heading} {...view}/>
  </div>;
}
