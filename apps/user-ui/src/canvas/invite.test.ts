import {describe,expect,it} from 'vitest';
import type {BoardCard,BoardLink,SendMessage} from '@nest/schemas';
import {cardTitle} from './Card';
import {CANT_ADD,INVITE_SUGGESTIONS,canAddAgents,inviteBlock,inviteAreaTitle,inviteConfirm,invitePlace,inviteSees,jobFailed,jobMessage,linkedTitles} from './invite';

const open = (participants: {subscriberType: string; subscriberId: string}[] = []): Extract<BoardCard, {access: 'open'}> => ({canvasId: 'v1', channelId: 'c1', x: 0, y: 0, w: 280, version: 1,
  placedBy: 'me', placedAt: 1, access: 'open', title: 'Q4 plan', projectId: null, participants, archived: false, canManage: true, forkOf: null});

describe('jobMessage', () => {
  it('posts the job as the person, mentioning and targeting the agent like a nudge', () => {
    expect(jobMessage('c1', 'Pip', '  Review the PR ', 'm1')).toEqual({id: 'm1', channelId: 'c1', text: '@Pip Review the PR',
      mentions: [{kind: 'AGENT', name: 'Pip', start: 0, end: 4}], attachments: [], targetAgentName: 'Pip'});
  });
  it('makes a fresh id when none is given', () => {
    const a = jobMessage('c1', 'Pip', 'Go'), b = jobMessage('c1', 'Pip', 'Go');
    expect(a.id).toBeTruthy();
    expect(a.id).not.toBe(b.id);
  });
});

describe('inviteBlock', () => {
  it("says the person can't add when they cannot manage the chat", () => {
    expect(inviteBlock(open(), 'Pip', false)).toBe(CANT_ADD);
    expect(CANT_ADD).toBe("You can't add people to this chat");
  });
  it('says the agent is already there when it is an agent participant', () => {
    expect(inviteBlock(open([{subscriberType: 'AGENT', subscriberId: 'Pip'}]), 'Pip', true)).toBe('Pip is already in this chat');
  });
  it('lets the invite through otherwise', () => {
    expect(inviteBlock(open([{subscriberType: 'HUMAN', subscriberId: 'Pip'}, {subscriberType: 'AGENT', subscriberId: 'Pom'}]), 'Pip', true)).toBeNull();
  });
  it('stops an invite to a missing or closed card', () => {
    expect(inviteBlock(undefined, 'Pip', true)).toBe(CANT_ADD);
    expect(inviteBlock({canvasId: 'v1', channelId: 'c1', x: 0, y: 0, w: 280, version: 1, placedBy: 'me', placedAt: 1, access: 'locked', ownerLabel: 'Ana'}, 'Pip', true)).toBe(CANT_ADD);
  });
});

describe('inviteSees', () => {
  it("lists the chat's history, its area's context and each chat linked into it", () => {
    expect(inviteSees({areaTitle: 'Billing', linkedTitles: ['Refunds']})).toEqual(["This chat's history", 'Billing context', 'Linked: Refunds']);
  });
  it('leaves out the context line outside an area', () => {
    expect(inviteSees({areaTitle: null, linkedTitles: []})).toEqual(["This chat's history"]);
    expect(inviteSees({areaTitle: null, linkedTitles: ['A', 'B']})).toEqual(["This chat's history", 'Linked: A', 'Linked: B']);
  });
});

describe('INVITE_SUGGESTIONS', () => {
  it('are the three generic jobs', () => {
    expect(INVITE_SUGGESTIONS).toEqual(["Review what's here", 'Summarize where this stands', 'Take the next step']);
  });
});

describe('invitePlace', () => {
  const box = {left: 100, top: 60, width: 1000, height: 700};
  const size = {width: 340, height: 300};
  it('sits 18 px right of and 60 px above the drop, in the box', () => {
    expect(invitePlace({x: 400, y: 400}, box, size)).toEqual({left: 318, top: 280});
  });
  it('stays 16 px inside the box on every side', () => {
    expect(invitePlace({x: 1090, y: 750}, box, size)).toEqual({left: 1000 - 340 - 16, top: 700 - 300 - 16});
    expect(invitePlace({x: 90, y: 70}, box, size)).toEqual({left: 16, top: 16});
  });
});

describe('inviteConfirm', () => {
  const pip = [{subscriberType: 'AGENT', subscriberId: 'Pip'}];
  const run = (added: boolean, job: string, current: {card: BoardCard | undefined; canManage: boolean} = {card: open(), canManage: true}) => {
    const calls: string[] = [], posted: SendMessage[] = [];
    const done = inviteConfirm({
      current: () => current,
      add: async (channelId, agent) => { calls.push(`add ${channelId} ${agent}`); return added; },
      post: async message => { calls.push('post'); posted.push(message); },
    }, {channelId: 'c1', agent: 'Pip'}, job);
    return {calls, posted, done};
  };
  it('adds the agent, then posts a non-empty job', async () => {
    const {calls, posted, done} = run(true, ' Take the next step ');
    expect(await done).toBe('posted');
    expect(calls).toEqual(['add c1 Pip', 'post']);
    expect(posted[0]).toMatchObject({channelId: 'c1', text: '@Pip Take the next step', targetAgentName: 'Pip'});
  });
  it('only adds with a blank job', async () => {
    const {calls, done} = run(true, '   ');
    expect(await done).toBe('added');
    expect(calls).toEqual(['add c1 Pip']);
  });
  it('posts nothing when the add fails', async () => {
    const {calls, done} = run(false, 'Review the PR');
    expect(await done).toBe('failed');
    expect(calls).toEqual(['add c1 Pip']);
  });
  it('skips the add but still posts the job when the agent joined meanwhile', async () => {
    const {calls, done} = run(true, 'Review the PR', {card: open(pip), canManage: true});
    expect(await done).toBe('posted');
    expect(calls).toEqual(['post']);
    const blank = run(true, ' ', {card: open(pip), canManage: true});
    expect(await blank.done).toBe('added');
    expect(blank.calls).toEqual([]);
  });
  it('does nothing when the person can no longer add to the chat', async () => {
    for (const current of [{card: open(), canManage: false}, {card: undefined, canManage: true}]) {
      const {calls, done} = run(true, 'Review the PR', current);
      expect(await done).toBe('blocked');
      expect(calls).toEqual([]);
    }
  });
});

describe('jobFailed', () => {
  it('says the agent was added but its job was not sent', () => {
    expect(jobFailed('Pip')).toBe("Pip was added, but its job wasn't sent. Mention Pip in the chat to try again.");
  });
});

describe('linkedTitles', () => {
  const card = (channelId: string, title: string): BoardCard => ({...open(), channelId, title});
  const link = (id: string, from: string, to: string, on: boolean): BoardLink => ({id, kind: 'link', from, to, on, access: 'open', label: 'results',
    what: 'results', when: 'done', who: null, pausedReason: null, canManage: true, canEdit: true});
  it("lists the titles of the chats linked into this one by links that are on", () => {
    const cards = [card('c1', 'Q4 plan'), card('a', 'Refunds'), card('b', 'Paused feed'), card('d', 'Outgoing')];
    const links = [link('l1', 'a', 'c1', true), link('l2', 'b', 'c1', false), link('l3', 'c1', 'd', true),
      {id: 'l4', kind: 'link', from: 'd', to: 'c1', on: true, access: 'locked'} as BoardLink];
    expect(linkedTitles(links, cards, 'c1', cardTitle)).toEqual(['Refunds']);
  });
});

describe('inviteAreaTitle', () => {
  const homed = (home: Extract<BoardCard, {access: 'open'}>['home']) => ({...open(), home});
  it('names the area only when it is the chat\'s home and available', () => {
    expect(inviteAreaTitle(homed({isHere: true, label: 'Billing'}), 'Billing')).toBe('Billing');
  });
  it('gives no area line when the home is elsewhere, gone, unset or the card is closed', () => {
    expect(inviteAreaTitle(homed({isHere: false, label: 'Other'}), 'Billing')).toBeNull();
    expect(inviteAreaTitle(homed({isHere: true, label: 'Billing', available: false}), 'Billing')).toBeNull();
    expect(inviteAreaTitle(homed(null), 'Billing')).toBeNull();
    expect(inviteAreaTitle(open(), 'Billing')).toBeNull();
    expect(inviteAreaTitle(homed({isHere: true, label: 'Billing'}), null)).toBeNull();
  });
});

describe('canAddAgents', () => {
  const me = {id: 'h1', username: 'admin'};
  const theirs = {...open([{subscriberType: 'HUMAN', subscriberId: 'admin'}]), canManage: false};
  const chat = {ownerHumanId: 'h9', participants: [{subscriberType: 'HUMAN', subscriberId: 'admin'}]};
  it('lets a canvas editor who is in a chat add agents, though the engine says they cannot manage it', () => {
    expect(canAddAgents({card: theirs, manageable: false, role: 'edit', viewer: me, chat})).toBe(true);
    expect(canAddAgents({card: theirs, manageable: false, role: 'owner', viewer: me, chat: {ownerHumanId: 'h1', participants: []}})).toBe(true);
  });
  it('keeps the chat owner rule otherwise: viewers, people outside the chat, archived and locked chats', () => {
    expect(canAddAgents({card: theirs, manageable: true, role: 'view', viewer: me, chat})).toBe(true);
    expect(canAddAgents({card: theirs, manageable: false, role: 'view', viewer: me, chat})).toBe(false);
    expect(canAddAgents({card: theirs, manageable: false, role: 'edit', viewer: me, chat: {ownerHumanId: 'h9', participants: []}})).toBe(false);
    expect(canAddAgents({card: {...theirs, archived: true}, manageable: false, role: 'edit', viewer: me, chat})).toBe(false);
    expect(canAddAgents({card: theirs, manageable: false, role: 'edit', viewer: me, chat: undefined})).toBe(false);
  });
});
