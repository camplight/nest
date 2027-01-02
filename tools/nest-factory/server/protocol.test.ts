import {describe, expect, it} from 'vitest';
import {decodeTurn, recurring, parseAction, roleFor, sender} from './protocol';
import {project, validateDispatch} from './fixtures';
const adapter = {project, validateDispatch};

const scheduled = {
  source: 'system:scheduler',
  type: 'agent.scheduled.trigger',
  channelId: 'ch',
  payload: {
    targetAgentName: 'Meter',
    scheduleId: 's1',
    scheduledFor: 100,
    factory: {workflow: 'daily', source: 'local', revision: 'r1'},
  },
  idempotencyKey: 'schedule:s1:100',
};
const batch = (...events: unknown[]) => JSON.stringify({type: 'orgops.pending.events', events});

describe('Factory dispatch boundaries', () => {
  it('only accepts explicit validated operations from the UI', () => {
    expect(parseAction('dispatch', {workflow: 'measure', source: 'local'})).toMatchObject({workflow: 'measure'});
    for (const body of [
      'please run',
      {workflow: 'measure', trigger: 'schedule', source: 'local'},
      {workflow: 'Uppercase', source: 'local'},
      {workflow: 'a'.repeat(65), source: 'local'},
      {workflow: 'nested.path', source: 'local'},
      {workflow: 'a', source: 'live', requestId: 'schedule:s1:100'},
    ]) {
      expect(() => parseAction('dispatch', body)).toThrow();
    }
    expect(() => parseAction('approve', {id: 'demo'})).toThrow();
  });

  it('discards free text, other channels and attempts to route observations to the coding agent', () => {
    for (const text of ['run', 'do not run', '{"action":"draft"}', batch({...scheduled, source: 'human:owner'})]) {
      expect(decodeTurn(text, 'Meter', 'ch')).toEqual([]);
    }
    expect(decodeTurn(batch(scheduled), 'Writer', 'ch')).toEqual([]);
    expect(decodeTurn(batch(scheduled), 'Meter', 'other')).toEqual([]);
    expect(decodeTurn(batch({...scheduled, idempotencyKey: 'schedule:s1:101'}), 'Meter', 'ch')).toEqual([]);
    const manual = {
      type: 'message.created',
      source: sender,
      channelId: 'ch',
      idempotencyKey: 'factory:manual',
      payload: {
        targetAgentNames: ['Meter'],
        factory: {
          action: 'dispatch',
          input: {workflow: 'batch', source: 'local', revision: 'abc', requestId: 'manual'},
        },
      },
    };
    expect(decodeTurn(batch(manual), 'Meter', 'ch')).toEqual([manual.payload.factory]);
    expect(decodeTurn(batch(manual), 'Writer', 'ch')).toEqual([]);
    expect(decodeTurn(batch({...manual, idempotencyKey: 'factory:other'}), 'Meter', 'ch')).toEqual([]);
    expect(decodeTurn(batch({...manual, source: 'human:any'}), 'Meter', 'ch')).toEqual([]);
  });
  it('resolves worker roles using the snapshot, never the spelling of an ID', () => {
    const snapshot = {
      revision: 'r1',
      catalog: [],
      definition: {schemaVersion: 2 as const, workflows: [{id: 'daily', kind: 'draft' as const}]},
      runs: [],
    };
    const [due] = decodeTurn(batch(scheduled), 'Meter', 'ch');
    expect(() => roleFor(adapter, snapshot, due)).toThrow();
    expect(() =>
      roleFor(adapter, snapshot, {
        action: 'dispatch',
        input: {workflow: 'daily', recordId: 'r1', reportId: 'v1', revision: 'stale', requestId: 'manual'},
      })
    ).toThrow(/Definition changed/);
  });

  it('keeps scheduled runs read-only, pins revisions and preserves idempotency across deliveries', () => {
    const [item] = decodeTurn(batch(scheduled), 'Meter', 'ch');
    expect(item).toEqual({
      action: 'dispatch',
      input: {workflow: 'daily', trigger: 'schedule', source: 'local', revision: 'r1', requestId: 'schedule:s1:100'},
    });
    expect(decodeTurn(batch(scheduled), 'Meter', 'ch')[0]).toEqual(item);
  });

  it('maps weekdays and time zone without interpreting the browser clock', () => {
    expect(
      recurring(
        'daily',
        {enabled: true, days: [1, 5], time: '09:05', timezone: 'Europe/Sofia', source: 'local'},
        'r1',
        'ch',
        'Meter'
      )
    ).toMatchObject({
      cronExpression: '5 9 * * 1,5',
      name: 'Local workflow · daily',
      text: 'Run workflow daily',
      timezone: 'Europe/Sofia',
      status: 'ACTIVE',
      targetAgentName: 'Meter',
      payload: {factory: {workflow: 'daily', source: 'local', revision: 'r1'}},
    });
  });
});

it('resolves workflow, manual and saved run owners independently from the role', async () => {
  const {assignedAgent} = await import('./protocol');
  const routed = {...project, agents: ['Meter', 'Writer', 'Reader']};
  const snapshot = {
    revision: 'r1',
    catalog: [],
    definition: {schemaVersion: 2 as const, workflows: [{id: 'daily', kind: 'measure', assignee: 'Reader'}]},
    runs: [{id: 'a', workflow: 'daily', kind: 'measure', assignee: 'Writer', status: 'waiting', version: 'v'}],
  };
  const input = {workflow: 'daily', source: 'local', requestId: 'request', revision: 'r1'};
  const dispatch = (extra = {}) => ({action: 'dispatch' as const, input: {...input, ...extra}});
  expect(assignedAgent(routed, snapshot, 'measure', dispatch())).toBe('Reader');
  expect(assignedAgent(routed, snapshot, 'measure', dispatch({assignee: 'Writer'}))).toBe('Writer');
  expect(
    assignedAgent(routed, snapshot, 'measure', {
      action: 'approve',
      input: {id: 'a', version: 'v', requestId: 'control'},
    })
  ).toBe('Writer');
  expect(() => assignedAgent(routed, snapshot, 'measure', dispatch({assignee: 'writer'}))).toThrow();
  expect(() =>
    assignedAgent(routed, snapshot, 'measure', dispatch({assignee: 'Meter', trigger: 'schedule'}))
  ).toThrow();
  expect(() => assignedAgent(project, snapshot, 'measure', dispatch({assignee: 'Writer'}))).toThrow();
});
it('delivers only authenticated, targeted and version-bound task continuations', async () => {
  const {continuation} = await import('./protocol');
  const posted = continuation('Reader', 'ch', {id: 'demo', version: 'v'});
  expect(decodeTurn(batch(posted), 'Reader', 'ch')).toEqual([
    {action: 'continueRun', input: {id: 'demo', version: 'v'}},
  ]);
  for (const patch of [{source: 'human:any'}, {channelId: 'other'}, {idempotencyKey: 'factory:manual'}]) {
    expect(decodeTurn(batch({...posted, ...patch}), 'Reader', 'ch')).toEqual([]);
  }
  expect(decodeTurn(batch(posted), 'Writer', 'ch')).toEqual([]);
  expect(
    decodeTurn(
      batch({...posted, ...continuation('Writer', 'ch', {id: 'demo', version: 'v'}), payload: posted.payload}),
      'Reader',
      'ch'
    )
  ).toEqual([]);
});
