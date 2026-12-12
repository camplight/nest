import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {AgentsOverview} from './AgentsOverview';
import type {ChatItem} from './chat-index';
import type {Agent} from './types';

const noop = () => {};
const withAgent = (channelId: string, agent: string, over: Partial<ChatItem> = {}): ChatItem => ({
  channelId, projectId: null, kind: 'agent', name: `Chat ${channelId}`, description: `With ${agent}`, agent,
  participants: [{subscriberType: 'HUMAN', subscriberId: 'me'}, {subscriberType: 'AGENT', subscriberId: agent}], participantNames: ['me', agent],
  archived: false, archivedAt: null, archivedBy: null, starred: false, starredAt: null, activityAt: 1000, unread: 0, tag: null, joined: true, visited: false, canManage: true, ...over,
});
const agents: Agent[] = [
  {name: 'Moss', description: 'Your personal assistant.', runtimeState: 'RUNNING', mode: 'CLASSIC', visibility: 'PRIVATE', ownerHumanId: 'me'},
  {name: 'SalesAgent', description: 'Finds leads.', runtimeState: 'STOPPED', visibility: 'PUBLIC'},
  {name: 'Switchyard', description: 'Connects canvas links.', runtimeState: 'STOPPED', visibility: 'PUBLIC'},
];
const render = (over: Partial<Parameters<typeof AgentsOverview>[0]> = {}) => renderToStaticMarkup(<AgentsOverview
  agents={agents} userId="me" personalAgent="Moss" serviceAgent="Switchyard" chats={[]} shared={[]} setupEntry={null}
  onNewChat={noop} onPicker={noop} onSettings={noop} onConnectedApps={noop} onOpenShared={noop} onAdd={noop} onOpenChat={noop} onOpen={noop}
  {...over}/>);
const section = (html: string, label: string) => {
  const start = html.indexOf(`aria-label="${label}"`);
  if (start < 0) return '';
  const end = html.indexOf('</section>', start);
  return html.slice(start, end);
};

describe('Agents overview', () => {
  it('hero card only with a personal agent', () => {
    const hero = section(render(), 'Your agent');
    expect(hero).toContain('>Moss<');
    expect(hero).toContain('Your agent');
    expect(hero).toContain('Running');
    expect(hero).toContain('Your personal assistant.');
    expect(hero).toContain('＋ New chat with Moss');
    expect(hero).toContain('>Settings<');
    expect(hero).toContain('>Connected apps<');
    expect(render({personalAgent: null})).not.toContain('aria-label="Your agent"');
    // Without a personal agent, Moss is one of the team.
    expect(section(render({personalAgent: null}), 'Team agents')).toContain('>Moss<');
  });
  it('hero lists the latest 3 chats with the personal agent and All n', () => {
    const chats = [1, 2, 3, 4].map(n => withAgent(`m${n}`, 'Moss', {activityAt: n * 100, name: `Talk ${n}`}));
    const hero = section(render({chats: [...chats, withAgent('old', 'Moss', {archived: true, name: 'Archived talk'})]}), 'Your agent');
    expect(hero).toContain('All 4 →');
    expect(hero).toContain('Talk 4');
    expect(hero).toContain('Talk 2');
    expect(hero).not.toContain('Talk 1');
    expect(hero).not.toContain('Archived talk');
    const unjoined = section(render({chats: [...chats, withAgent('pub', 'Moss', {activityAt: 9999, name: 'Public room', joined: false, tag: 'Public'})]}), 'Your agent');
    expect(unjoined).not.toContain('Public room');
    expect(unjoined).toContain('All 4 →');
    expect(hero.indexOf('Talk 4')).toBeLessThan(hero.indexOf('Talk 3'));
  });
  it('service agent appears only under System with the background copy and no buttons', () => {
    const html = render();
    const system = section(html, 'System');
    expect(system).toContain('>Switchyard<');
    expect(system).toContain('Works in the background. You don&#x27;t chat with it.');
    expect(system).not.toContain('<button');
    expect(section(html, 'Team agents')).not.toContain('Switchyard');
    expect(section(html, 'Your agent')).not.toContain('Switchyard');
    expect(html.split('Switchyard').length - 1).toBe(1);
    // Not set, or not in the list: no System section.
    expect(render({serviceAgent: null})).not.toContain('aria-label="System"');
    expect(render({serviceAgent: 'Gone'})).not.toContain('aria-label="System"');
  });
  it('NestSystem-like system-role agent stays in Team with + Chat', () => {
    const html = render({agents: [...agents, {name: 'NestSystem', role: 'SYSTEM', runtimeState: 'RUNNING', mode: 'WRAPPED', visibility: 'PUBLIC'} as Agent]});
    const team = section(html, 'Team agents');
    expect(team).toContain('>NestSystem<');
    expect(team).toContain('aria-label="Start a new chat with NestSystem"');
    expect(team).toContain('＋ Chat');
    expect(section(html, 'System')).not.toContain('NestSystem');
  });
  it("Teammates' agents hidden when empty", () => {
    expect(render()).not.toContain("Teammates&#x27; agents");
    const shared = section(render({shared: [{name: 'Maria assistant', owner: 'Maria K.'}]}), 'Teammates&#x27; agents');
    expect(shared).toContain('Maria assistant');
    expect(shared).toContain('Owned by Maria K.');
    expect(shared).toContain('>Chat<');
    expect(shared).not.toContain('＋');
  });
  it('no count cards', () => {
    const html = render();
    expect(html).not.toContain('dashboard-stat');
    expect(html).not.toMatch(/<h2[^>]*>Running<\/h2>/);
    expect(html).not.toMatch(/<h2[^>]*>Stopped<\/h2>/);
  });
  it('n chats with you', () => {
    const chats = [withAgent('a', 'SalesAgent'), withAgent('b', 'SalesAgent'), withAgent('c', 'SalesAgent', {archived: true}), withAgent('d', 'Moss')];
    const team = section(render({chats}), 'Team agents');
    expect(team).toContain('2 chats with you');
    const one = section(render({chats: [withAgent('a', 'SalesAgent')]}), 'Team agents');
    expect(one).toContain('1 chat with you');
    // An unjoined public chat that includes the agent is not a chat with you.
    const unjoined = section(render({chats: [withAgent('a', 'SalesAgent'), withAgent('p', 'SalesAgent', {joined: false, tag: 'Public'})]}), 'Team agents');
    expect(unjoined).toContain('1 chat with you');
  });
  it('header: find, add and new chat with', () => {
    const html = render();
    expect(html).toContain('placeholder="Find an agent"');
    expect(html).toContain('＋ Add an agent');
    expect(html).toContain('＋ New chat with… ▾');
    expect(render({add: null})).not.toContain('＋ Add an agent');
  });
});
