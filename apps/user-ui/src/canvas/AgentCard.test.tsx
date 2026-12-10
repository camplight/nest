import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {AgentCard,AgentCardView,shortModel,type AgentCardViewProps} from './AgentCard';
import type {Agent} from '../types';

const noop=()=>{};
const moss:Agent={name:'Moss',description:'Writes the weekly digest.\nAnd more.',modelId:'openrouter:anthropic/claude-sonnet-4.5',visibility:'PUBLIC',ownerHumanId:'ana'};
const owners=new Map([['me','Me'],['ana','Ana']]);
const view=(over:Partial<AgentCardViewProps>={})=>renderToStaticMarkup(<AgentCardView agent={moss} humanId="me" owners={owners}
  details={{enabledSkills:['web-search','pdf'],assignedRunnerId:'runner-7'}} onEdit={noop} onClose={noop} {...over}/>);

describe('the short model name',()=>{
  it('drops the provider prefix and the vendor path',()=>{
    expect(shortModel('openrouter:anthropic/claude-sonnet-4.5')).toBe('claude-sonnet-4.5');
    expect(shortModel('openai-compatible:llama3')).toBe('llama3');
    expect(shortModel('gpt-5')).toBe('gpt-5');
    expect(shortModel(undefined)).toBe('');
    expect(shortModel('  ')).toBe('');
    // The engine's id for an agent that runs in its own runtime is not a model.
    expect(shortModel('wrapped:none')).toBe('');
    expect(shortModel('wrapped:acp')).toBe('');
  });
});

describe('the agent card',()=>{
  it('is a dialog headed by the agent, its role on one line',()=>{
    const html=renderToStaticMarkup(<AgentCard agent={moss} humanId="me" owners={owners} anchor={null} load={()=>new Promise(noop)} onClose={noop}/>);
    expect(html).toMatch(/role="dialog" aria-label="Agent Moss"/);
    expect(html).toContain('class="canvas-flow-pop agent-card');
    expect(html).toMatch(/<h2[^>]*>Moss<\/h2>/);
    expect(html).toContain('Writes the weekly digest.');
    expect(html).not.toContain('And more.');
  });
  it('reads its model, skills and runner',()=>{
    const html=view();
    expect(html).toMatch(/Model<\/div><div[^>]*>openrouter:anthropic\/claude-sonnet-4\.5</);
    expect(html).toMatch(/<span class="pick txt">web-search<\/span><span class="pick txt">pdf<\/span>/);
    expect(html).toMatch(/Runs on<\/div><div[^>]*>runner-7</);
  });
  it('says what is empty: no skills, no runner, no model',()=>{
    const html=view({agent:{...moss,modelId:undefined},details:{enabledSkills:[],assignedRunnerId:undefined}});
    expect(html).toContain('None enabled');
    expect(html).toContain('Unassigned');
    expect(html).toContain('Not configured');
  });
  it('leaves the model and skills to an agent that runs in its own runtime',()=>{
    const html=view({agent:{...moss,mode:'WRAPPED'}});
    expect(html.match(/Managed by external runtime/g)).toHaveLength(2);
    expect(html).not.toContain('web-search');
    expect(view({agent:{...moss,modelId:'wrapped:acp'}}).match(/Managed by external runtime/g)).toHaveLength(2);
  });
  it('waits for the details, and says when it could not read them',()=>{
    expect(view({details:'loading'}).match(/Loading…/g)).toHaveLength(2);
    expect(view({details:'error'}).match(/Not available to you/g)).toHaveLength(2);
    // The model comes from the roster, so it shows either way.
    expect(view({details:'error'})).toContain('claude-sonnet-4.5');
  });
  it('says who changes its defaults, with Edit agent only for an agent the person may edit',()=>{
    const team=view();
    expect(team).toContain('Ana&#x27;s team agent. You can change its defaults in Agents.');
    expect(team).toMatch(/<a class="btn" href="\/\?view=agents&amp;agent=Moss&amp;tab=settings"[^>]*>Edit agent<\/a>/);
    const mine=view({agent:{...moss,visibility:'PRIVATE',ownerHumanId:'me'}});
    expect(mine).toContain('Moss is yours. You change its defaults in Agents.');
    expect(mine).toContain('Edit agent');
    const theirs=view({agent:{...moss,visibility:'PRIVATE',ownerHumanId:'ana'}});
    expect(theirs).toContain('Owned by Ana. Only they change its defaults.');
    expect(theirs).not.toContain('Edit agent');
    expect(view({agent:{...moss,visibility:'PRIVATE',ownerHumanId:'zed'}})).toContain('Owned by someone else. Only they change its defaults.');
    expect(view({onEdit:undefined})).not.toContain('Edit agent');
  });
  it('has Done',()=>{
    expect(view()).toMatch(/<button type="button" class="btn pri">Done<\/button>/);
  });
});

describe('the agent card before its details load',()=>{
  it('shows the roster\'s model and waits for the rest',()=>{
    const html=renderToStaticMarkup(<AgentCard agent={moss} humanId="me" owners={owners} anchor={null} load={()=>new Promise(noop)} onClose={noop}/>);
    expect(html).toContain('claude-sonnet-4.5');
    expect(html.match(/Loading…/g)).toHaveLength(2);
  });
});
