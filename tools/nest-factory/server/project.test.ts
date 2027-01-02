import {it, expect} from 'vitest';
import {checkProject, runnerEnvironment, checkView} from './project';
import {project, validateDispatch} from './fixtures';

const module = {project, validateDispatch, runnerEnv: ['DEMO_READER'], createFactory: () => ({}), present: () => ({})};
it('fails before starting an incompatible project view or binding an unknown role', () => {
  const valid = {
    project,
    definition: {schemaVersion: 2, workflows: [{id: 'one', kind: 'draft'}]},
    revision: 'v1',
    catalog: [{action: 'note', kinds: ['draft'], fields: [], ports: ['next']}],
    dispatch: [{workflow: 'one', sources: []}],
    connections: [],
    reports: [],
    runs: [],
  };
  expect(() => checkView(project, valid)).not.toThrow();
  for (const change of [
    {project: null},
    {catalog: [{}]},
    {dispatch: []},
    {dispatch: [{workflow: 'one'}]},
    {definition: {schemaVersion: 2, workflows: [{id: 'one', kind: 'missing'}]}},
  ]) {
    expect(() => checkView(project, {...valid, ...change})).toThrow();
  }
});
it('binds unique role names and never builds workspace paths from unsafe agent names', () => {
  expect(() => checkProject(module)).not.toThrow();
  for (const roles of [
    [],
    [project.roles[0], project.roles[0]],
    [{id: 'test', agent: '../other'}],
    [{id: 'test', agent: 'Collector', canvas: {title: 'Only a title'}}],
    [{id: 'wrong/path', agent: 'Agent'}],
    [project.roles[0], {id: 'b', agent: project.roles[0].agent}],
  ]) {
    expect(() => checkProject({...module, project: {...project, roles}})).toThrow();
  }
  expect(() => checkProject({...module, validateDispatch: null})).toThrow();
});
it('forwards only declared project settings and blocks launcher overrides', () => {
  const env = {DEMO_READER: 'test', OTHER: 'private'};
  expect(runnerEnvironment(module.runnerEnv, env)).toEqual({DEMO_READER: 'test'});
  for (const name of [
    'PATH',
    'NODE_OPTIONS',
    'ORGOPS_RUNNER_TOKEN',
    'NEST_ROOT',
    'LD_PRELOAD',
    'FACTORY_AGENT',
    'FACTORY_CANVAS',
    'BASH_ENV',
  ]) {
    expect(() => runnerEnvironment([name], env)).toThrow();
  }
});
it('limits managed agents to exact unique safe names covering all role defaults', () => {
  for (const agents of [[], ['Writer'], ['Writer', 'Meter', 'meter'], ['Meter', 'Writer', '../Other'], 'Writer']) {
    expect(() => checkProject({...module, project: {...project, agents}})).toThrow();
  }
  expect(() => checkProject({...module, project: {...project, agents: ['Meter', 'Writer', 'Reader']}})).not.toThrow();
});
