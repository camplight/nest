import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {AppsChip,AppsHere,withAppHistory} from './AppsHere';
import type {EventRow} from '../types';
import type {AppCall} from '../app-activity';

const call=(id:string,app:string,appName:string):AppCall=>({id,channelId:'c1',agent:'Pip',at:1,app,appName,action:'x',kind:'read',label:null,state:'done'});
const calls=[call('1','github','GitHub'),call('2','slack','Slack')];

describe('AppsHere filter',()=>{
  it('renders chips as aria-pressed toggles',()=>{
    const html=renderToStaticMarkup(<AppsHere calls={calls} wrappedAgents={[]} selected="github" onSelect={()=>{}}/>);
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>(?:(?!<\/button>).)*GitHub/s);
    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>(?:(?!<\/button>).)*Slack/s);
  });
  it('shows the Showing only bar with Show all while one is active',()=>{
    const html=renderToStaticMarkup(<AppsHere calls={calls} wrappedAgents={[]} selected="github" onSelect={()=>{}}/>);
    expect(html).toContain('Showing only GitHub');
    expect(html).toContain('Show all');
  });
  it('has no bar when nothing is selected, and no toggles without a handler',()=>{
    expect(renderToStaticMarkup(<AppsHere calls={calls} wrappedAgents={[]} selected={null} onSelect={()=>{}}/>)).not.toContain('Show all');
    expect(renderToStaticMarkup(<AppsHere calls={calls} wrappedAgents={[]}/>)).not.toContain('aria-pressed');
  });
});

describe('the Setup summary\'s apps chip',()=>{
  const change=(id:string,app:string,appName:string):AppCall=>({...call(id,app,appName),kind:'change'});
  it('shows up to three app logos, named for screen readers',()=>{
    const html=renderToStaticMarkup(<AppsChip calls={[...calls,call('3','gmail','Gmail'),call('4','notion','Notion')]} selected={null}/>);
    expect(html).toMatch(/^<span class="dotsep" aria-hidden="true">·<\/span><span class="sm-chip apps-chip" title="Apps here: GitHub, Slack, Gmail, Notion">/);
    expect(html.match(/connection-app-logo/g)).toHaveLength(3);
    expect(html).not.toContain('change');
  });
  it('counts the changes outside Nest, as a warning',()=>{
    const one=renderToStaticMarkup(<AppsChip calls={[...calls,change('5','github','GitHub')]} selected={null}/>);
    expect(one).toContain('<b class="warn">1 change</b>');
    expect(renderToStaticMarkup(<AppsChip calls={[change('5','github','GitHub'),change('6','slack','Slack')]} selected={null}/>)).toContain('<b class="warn">2 changes</b>');
  });
  it('says the chat shows one app only while the filter is on, so a closed Setup still tells',()=>{
    expect(renderToStaticMarkup(<AppsChip calls={calls} selected="slack"/>)).toContain('only Slack');
  });
  it('is nothing without calls',()=>{
    expect(renderToStaticMarkup(<AppsChip calls={[]} selected={null}/>)).toBe('');
  });
});

describe('the chat\'s app history',()=>{
  const row=(id:string,type:string,createdAt:number,payload:unknown={}):EventRow=>({id,type,source:'agent:Pip',channelId:'c1',createdAt,payload});
  it('adds the tool events the thread has not paged in yet, once each, and nothing else',()=>{
    const history=[row('t9','tool.executed',9),row('t1','tool.started',1)];
    const loaded=[row('m1','message.created',10),row('t9','tool.executed',9,{fresh:true}),row('t10','tool.started',11)];
    const merged=withAppHistory(history,loaded);
    expect(merged.map(e=>e.id).sort()).toEqual(['t1','t10','t9']);
    // The loaded copy wins: it is the newer read.
    expect(merged.find(e=>e.id==='t9')!.payload).toEqual({fresh:true});
  });
  it('is the loaded tool events alone before the history arrives',()=>{
    expect(withAppHistory([],[row('m1','message.created',1),row('t1','tool.started',2)]).map(e=>e.id)).toEqual(['t1']);
  });
});
