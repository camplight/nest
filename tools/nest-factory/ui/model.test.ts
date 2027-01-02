import { scheduleError } from '../schedules';
import { describe, expect, it } from 'vitest';
import { connect, copyFlow, edit, hasConflict, insert, isDirty, itemLink, nodeConfig, nodeHint, referencesTo, dispatchInput,
  moveStep, positions, remove, type Draft, type Report, type CatalogItem, type Stage, type Workflow } from './model';

const step = (id:string): Stage => ({id, title:id, action:id, config:{}, approval:false});
const chain = ():Workflow => ({
  id:'my-flow',title:'My flow',kind:'publish',entry:'first',
  nodes:['first','second','last'].map(step),
  edges:[{from:'first',port:'next',to:'second'}, {from:'second',port:'next',to:'last'}],
});
const original: Draft = {revision:'v1',definition:{schemaVersion:2,project:'Example',workflows:[chain()]}};

describe('workflow editor', () => {
  it('updates one draft without modifying saved data and reports concurrent changes', () => {
    const next = edit(original,d=>{d.workflows[0].nodes[0].approval=true});
    expect(isDirty(next,original)).toBe(true);
    expect(next.definition.workflows[0].nodes[0].approval).toBe(true);
    expect(original.definition.workflows[0].nodes[0].approval).toBe(false);
    expect(next.revision).toBe('v1');
    expect(hasConflict(next,original)).toBe(false);
    expect(hasConflict(next,{...original,revision:'v2'})).toBe(true);
  });

  it('inserts a branch in an existing path and can rewire either outcome independently',()=>{
    const flow = chain();
    insert(flow,step('branch'),['yes','no'],{from:'first',port:'next'});
    expect(flow.edges).toContainEqual({from:'first',port:'next',to:'branch'});
    expect(flow.edges).toContainEqual({from:'branch',port:'yes',to:'second'});
    connect(flow,{from:'branch',port:'no'},'last');
    connect(flow,{from:'branch',port:'yes'},'second');
    expect(flow.edges.filter(e=>e.from==='branch')).toHaveLength(2);
    expect(flow.edges).toContainEqual({from:'branch',port:'no',to:'last'});
    connect(flow,{from:'branch',port:'no'},'');
    expect(flow.edges.some(e=>e.port==='no')).toBe(false);
  });

  it('moves execution order and handles removal of the entry or a shared target',()=>{
    const flow = chain();
    moveStep(flow,'first','second');
    expect(flow.entry).toBe('second');
    expect(flow.edges).toContainEqual({from:'second',port:'next',to:'first'});
    expect(flow.edges).toContainEqual({from:'first',port:'next',to:'last'});
    remove(flow,'second');
    expect(flow.entry).toBe('first');
    remove(flow,'first');
    expect(flow.entry).toBe('last');
    expect(flow.edges).toEqual([]);
  });

  it('copies a workflow with independent options and a disabled schedule',()=>{
    const flow = chain();
    flow.kind = 'inspect';
    flow.schedule = {enabled:true,days:[1],time:'09:45',timezone:'UTC',source:'local'};
    const dupe = copyFlow([flow],flow);
    expect(dupe.id).not.toBe(flow.id);
    expect(dupe.schedule?.enabled).toBe(false);
    expect(dupe.nodes[0]).not.toBe(flow.nodes[0]);
    expect(flow.schedule.enabled).toBe(true);
  });

  it('lays out disconnected and cyclic drafts, including manual node placement',()=>{
    const flow = chain();
    flow.nodes[0].position={x:500,y:100};
    const layout = positions(flow);
    expect(layout.get('first')).toEqual({x:500,y:100});
    flow.edges.push({from:'last',to:'second',port:'next'});
    expect(positions(flow,true).size).toBe(3);
  });

  it('uses catalog hints and role-specific workflow bindings for arbitrary actions',()=>{
    const flow = chain();
    const item:CatalogItem = {
      action:'first',title:'Collect',description:'Read the inbox',agent:'reader',kinds:['publish'],ports:['next'],
      fields:[{key:'destination',label:'Next workflow',type:'workflow',default:'',kind:'dispatch'}],
      hint:'Deliver to {destination}',
    };
    flow.nodes[0].config = {destination:'fulfil',extra:'fulfil'};
    flow.nodes[1].config = {destination:'fulfil'};
    expect(nodeHint(flow.nodes[0],item)).toBe('Deliver to fulfil');
    expect(referencesTo([flow],[item],'fulfil')).toEqual([{flow,node:flow.nodes[0],key:'destination'}]);
    expect(nodeHint(step('custom'))).toBe('custom');
  });

  it('sends only IDs for a current record and blocks stale choices',()=>{
    const report = {id:'batch',source:'nightly',current:true,records:[{id:'r',title:'Name'}]} as Report;
    const source = {id:'nightly',title:'Nightly',description:'Schedule',submit:'Go'};
    const pick = {workflow:'shipping',source,report,recordId:'r'};
    expect(dispatchInput(pick)).toEqual({workflow:'shipping',reportId:'batch',recordId:'r'});
    expect(dispatchInput({...pick,report:{...report,current:false}})).toBeUndefined();
    expect(dispatchInput({...pick,report:{...report,dispatchable:false}})).toBeUndefined();
    expect(dispatchInput({...pick,recordId:'missing'})).toBeUndefined();
    expect(dispatchInput({...pick,source:{...source,missing:'No access'}})).toBeUndefined();
    expect(dispatchInput({workflow:'shipping',source})).toEqual({workflow:'shipping',source:'nightly'});
    expect(dispatchInput({workflow:'shipping',source,url:'https://example.test/items/123'})).toEqual({
      workflow:'shipping',url:'https://example.test/items/123',
    });
  });

  it('resolves new field defaults without rewriting an older graph and preserves explicit zeros and blanks',()=>{
    const flow=chain();
    const item:CatalogItem={
      action:'first',title:'Collect',description:'Read the inbox',agent:'reader',kinds:['publish'],ports:['next'],
      fields:[
        {key:'source',label:'Source',type:'workflow',default:'incoming',kind:'dispatch',required:true},
        {key:'minimum',label:'Minimum',type:'number',default:3},
        {key:'limit',label:'Limit',type:'number',default:10},
      ],hint:'{source} · {minimum}',
    };
    const node=flow.nodes[0];
    node.config={minimum:0};
    expect(nodeHint(node,item)).toBe('incoming · 0');
    expect(referencesTo([flow],[item],'incoming')).toEqual([{flow,node,key:'source'}]);
    expect(nodeConfig(item,node.config)).toEqual({source:'incoming',minimum:0,limit:10});
    expect(node.config).toEqual({minimum:0});
    node.config.source='';
    expect(referencesTo([flow],[item],'incoming')).toEqual([]);
    expect(nodeConfig(item,node.config).source).toBe('');
  });

  it('validates enabled timers with draft sources, including clones and changed requirements',()=>{
    const flow = chain();
    flow.schedule = {enabled:true,days:[1],time:'09:45',timezone:'UTC',source:'remote'};
    const source = {id:'remote',title:'Remote',description:'Read the records',submit:'Run'};
    const dispatch = [{workflow:flow.id,sources:[source]}];
    const missing = [{workflow:flow.id,sources:[{...source,missing:'Connect first'}]}];
    const saved = {definition:{...original.definition,workflows:[flow]},dispatch};
    const copy = copyFlow([flow],flow);
    const draft = {...saved.definition,workflows:[flow,copy]};
    expect(scheduleError(saved,draft,dispatch)).toBe('');
    copy.schedule!.enabled = true;
    expect(scheduleError(saved,draft,dispatch)).toContain(copy.title);
    expect(scheduleError(saved,draft,[...dispatch,{workflow:copy.id,sources:[source]}])).toBe('');
    expect(scheduleError(saved,saved.definition,missing)).toContain('Connect first');
    expect(scheduleError({...saved,dispatch:missing},saved.definition,missing)).toBe('');
    flow.schedule.enabled = false;
    expect(scheduleError(saved,saved.definition,missing)).toBe('');
  });

  it('renders only normalized HTTPS links from the project',()=>{
    expect(itemLink('https://example.test/items/123')).toBe('https://example.test/items/123');
    for (const url of ['javascript:1','//example.test','https://admin:pass@example.test','http://example.test','data:,test'])
      expect(itemLink(url)).toBeUndefined();
  });
});
