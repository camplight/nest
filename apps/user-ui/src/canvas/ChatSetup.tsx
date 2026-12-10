// The open chat's collapsed Setup line (the mock's cfgBlock): a summary of its agents (`name · model`), its schedules
// and webhooks, how many chats it is connected to and the apps its agents used, opening onto the schedule strips, the
// links row (the mock's linksRow: `Gets from ← A`, `Passes to → B` chips that open the Hand-off popover), the agents row
// (the mock's setupRow: a chip per agent that opens its card) and "Apps here" (the mock's appbar, portalled in by the
// chat's thread). Connecting is the header's connect button. Loose chats have no links row. Whether it is open is
// remembered per person in this browser.
import {Fragment,useContext,useState,type ReactNode} from 'react';
import {AgentAvatar} from '../components/AgentAvatar';
import {ChatSetupSlotsContext} from '../chat/header-slots';
import type {Agent} from '../types';
import {runsWrapped,shortModel} from './AgentCard';
import type {LinkView} from './flows-api';
import {LinkIcon} from './Links';
import {ClockIcon} from './ScheduledList';

export type ChatSetupProps = {
  channelId: string;
  /** A chat that is not on this canvas: no links row. */
  loose: boolean;
  /** Every link touching this chat that the viewer can read (forks are counted and listed elsewhere). */
  links: readonly LinkView[];
  /** The schedule and webhook strips (a webhook: `When the webhook is called · {name} · {agent} · waiting for it`), first in the body. */
  schedules?: ReactNode;
  /** The summary's schedule chip (the mock's `sm-chip`): `missed run` (warn) or the first job's short rule (`webhook` for a webhook). */
  scheduleChip?: {text: string; warn: boolean} | null;
  /** The chat's agents, without the service agent, as the roster has them (a name alone when it does not). */
  agents: readonly Agent[];
  /** The signed-in person: the open state is theirs. */
  viewer: string;
  /** An agent's chip: its card (model, skills, where it runs), under the chip. */
  onOpenAgent(name: string, anchor: HTMLElement): void;
  /** A chip: that link's Hand-off popover, under the chip. */
  onOpenLink(link: LinkView, anchor: HTMLElement): void;
};

const openKey = (viewer: string) => `nest-canvas-setup-open:${viewer}`;
function readOpen(viewer: string) {
  try { return localStorage.getItem(openKey(viewer)) === '1'; } catch { return false; }
}
function writeOpen(viewer: string, open: boolean) {
  try { localStorage.setItem(openKey(viewer), open ? '1' : '0'); } catch {}
}

/**
 * Whether the chat has a Setup line: agents (their cards live there), a schedule or webhook, or a hand-off. A chat with
 * none of these has nothing to set up; its "Apps here" stays above the messages.
 */
export const setupShows = ({channelId, loose, links, agents, jobs}: {channelId: string; loose: boolean; links: readonly LinkView[]; agents: number; jobs: number}) =>
  agents > 0 || jobs > 0 || (!loose && connectedCount(channelId, links) > 0);

/** The summary's `{n} connected`: hand-off links into or out of this chat; fork lines are not counted. */
export const connectedCount = (channelId: string, links: readonly LinkView[]) =>
  links.filter(l => l.kind === 'link' && (l.from === channelId || l.to === channelId)).length;

export function ChatSetup({channelId, loose, links, schedules, scheduleChip, agents, viewer, onOpenAgent, onOpenLink}: ChatSetupProps) {
  const [open, setOpen] = useState(() => readOpen(viewer));
  const slots = useContext(ChatSetupSlotsContext);
  const ins = links.filter(l => l.kind === 'link' && l.to === channelId), outs = links.filter(l => l.kind === 'link' && l.from === channelId);
  const connected = loose ? 0 : connectedCount(channelId, links);
  const modelOf = (agent: Agent) => runsWrapped(agent) ? '' : shortModel(agent.modelId);
  const bits: {key: string; node: ReactNode}[] = [
    ...agents.map(agent => ({key: `a:${agent.name}`, node: <span className="sm-chip"><AgentAvatar name={agent.name} size={18}/>{modelOf(agent) ? `${agent.name} · ${modelOf(agent)}` : agent.name}</span>})),
    ...(scheduleChip ? [{key: 'schedule', node: <span className={`sm-chip${scheduleChip.warn ? ' warn' : ''}`}><ClockIcon/>{scheduleChip.text}</span>}] : []),
    ...(connected ? [{key: 'links', node: <span className="sm-chip"><LinkIcon/>{connected} connected</span>}] : []),
  ];
  const chip = (link: LinkView, dir: 'in' | 'out') => {
    const other = dir === 'in' ? link.fromTitle : link.toTitle;
    return <button key={link.id} type="button" className={`lnk${link.on ? '' : ' off'}`} aria-haspopup="dialog"
      title={`${dir === 'in' ? 'Gets results from' : 'Passes results to'} ${other}`} onClick={event => onOpenLink(link, event.currentTarget)}>
      {`${dir === 'in' ? '← ' : '→ '}${other}`}
    </button>;
  };
  return <details className="cfg" open={open} onToggle={event => {
    const next = event.currentTarget.open;
    if (next === open) return;
    setOpen(next);
    writeOpen(viewer, next);
  }}>
    <summary>
      {bits.map((bit, n) => <Fragment key={bit.key}>{n ? <span className="dotsep" aria-hidden="true">·</span> : null}{bit.node}</Fragment>)}
      <span ref={slots?.setChip} className="cfg-apps-chip"/>
      <span className="more">Setup</span>
    </summary>
    <div className="cfg-body">
      {schedules}
      {connected ? <div className="links-row">
        {ins.length ? <><span>Gets from</span>{ins.map(link => chip(link, 'in'))}</> : null}
        {outs.length ? <><span>Passes to</span>{outs.map(link => chip(link, 'out'))}</> : null}
      </div> : null}
      {agents.length ? <div className="setup-row">
        <span className="lbl">Setup</span>
        {agents.map(agent => <button key={agent.name} type="button" className="agchip" aria-haspopup="dialog" title={`${agent.name}: model, skills and where it runs`}
          onClick={event => onOpenAgent(agent.name, event.currentTarget)}>
          <AgentAvatar name={agent.name} size={20}/>{agent.name}{modelOf(agent) ? <em>{modelOf(agent)}</em> : null}
        </button>)}
      </div> : null}
      <div ref={slots?.setApps} className="cfg-apps"/>
    </div>
  </details>;
}
