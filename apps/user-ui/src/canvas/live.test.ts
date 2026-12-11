import {afterEach,describe,expect,it,vi} from 'vitest';
import type {EventRow} from '../types';
import {createCanvasLive,nudgeMessage,toSignal} from './live';

const now=Date.UTC(2026,10,8,12,0,0);
const min=60_000;
const started=(id:string,agent:string,channelId:string,at:number):EventRow=>({id,type:'agent.turn.started',source:`agent:${agent}`,createdAt:at,channelId,payload:{triggerEventId:`m-${id}`}});

function harness(seed:Record<string,unknown>={}){
  const urls:string[]=[];
  const fetchJson=vi.fn(async(url:string)=>{
    urls.push(url);
    for(const [prefix,value] of Object.entries(seed))if(url.startsWith(prefix)){if(value instanceof Error)throw value;return value;}
    if(url==='/api/mentions')return {items:[]};
    return [];
  }) as unknown as <T>(url:string)=>Promise<T>;
  const frames:(()=>void)[]=[];
  const live=createCanvasLive({fetchJson,now:()=>now,frame:callback=>{frames.push(callback);}});
  const flush=()=>{for(const callback of frames.splice(0))callback();};
  return {live,urls,frames,flush};
}

describe('createCanvasLive',()=>{
  it('seeds turn events, messages, lifecycle starts, agents and mentions',async()=>{
    const {live,urls}=harness({'/api/agents':[{name:'Pom',desiredState:'RUNNING',runtimeState:'RUNNING'}],'/api/events?type=agent.turn.started':[started('s1','Pom','c1',now-5*min)]});
    live.setCards([{channelId:'c1',agentNames:['Pom']}]);
    await live.refresh();
    expect(urls).toEqual(expect.arrayContaining([
      '/api/events?type=agent.turn.started&order=desc&limit=400',
      '/api/events?type=message.created&order=desc&limit=500',
      '/api/events?type=agent.lifecycle.started&limit=100&order=desc',
      '/api/agents',
      '/api/mentions',
    ]));
    expect(live.snapshot().get('c1')!.agents).toEqual([{name:'Pom',state:'working',since:now-5*min}]);
  });

  it('coalesces ingested events to one recompute per frame and keeps unchanged pulses identical',async()=>{
    const {live,frames,flush}=harness({'/api/agents':[{name:'Pom',desiredState:'RUNNING',runtimeState:'RUNNING'},{name:'Pip',desiredState:'RUNNING',runtimeState:'RUNNING'}]});
    live.setCards([{channelId:'c1',agentNames:['Pom']},{channelId:'c2',agentNames:['Pip']}]);
    await live.refresh();
    flush();
    const before=live.snapshot(),other=before.get('c2');
    const listener=vi.fn();
    live.subscribe(listener);
    live.ingest(started('s1','Pom','c1',now-min));
    live.ingest({id:'p1',type:'agent.turn.phase',source:'agent:Pom',createdAt:now-30_000,channelId:'c1',payload:{triggerEventId:'m-s1',phase:'thinking'}});
    expect(frames).toHaveLength(1);
    expect(live.snapshot()).toBe(before);
    flush();
    expect(listener).toHaveBeenCalledTimes(1);
    const after=live.snapshot();
    expect(after).not.toBe(before);
    expect(after.get('c1')!.agents[0].state).toBe('working');
    expect(after.get('c2')).toBe(other);
    // A status republish of the same event changes nothing visible: no new snapshot.
    live.ingest({...started('s1','Pom','c1',now-min),status:'DELIVERED'});
    flush();
    expect(live.snapshot()).toBe(after);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('a lifecycle start recomputes the agent as interrupted',async()=>{
    const {live,flush}=harness({'/api/agents':[{name:'Pom',desiredState:'RUNNING',runtimeState:'RUNNING'}],'/api/events?type=agent.turn.started':[started('s1','Pom','c1',now-5*min)]});
    live.setCards([{channelId:'c1',agentNames:['Pom']}]);
    await live.refresh();
    live.ingest({id:'l1',type:'agent.lifecycle.started',source:'system:runner',createdAt:now-min,payload:{targetAgentName:'Pom'}});
    flush();
    expect(live.snapshot().get('c1')!.agents[0].state).toBe('interrupted');
  });

  it('ignores events for channels without a card until one is added',async()=>{
    const {live,frames,flush}=harness({'/api/agents':[{name:'Pom',desiredState:'RUNNING',runtimeState:'RUNNING'}]});
    live.setCards([{channelId:'c1',agentNames:['Pom']}]);
    await live.refresh();
    flush();
    live.ingest(started('s1','Pom','loose',now-min));
    expect(frames).toHaveLength(0);
    live.setCards([{channelId:'c1',agentNames:['Pom']},{channelId:'loose',agentNames:['Pom']}]);
    flush();
    expect(live.snapshot().get('loose')!.agents[0].state).toBe('working');
  });
});

describe('seed cost',()=>{
  it('asks the engine for exact event types only, which it reads by index, never a type prefix',async()=>{
    const {live,urls}=harness();
    await live.refresh();
    expect(urls.filter(url=>url.includes('typePrefix'))).toEqual([]);
    expect(urls).toEqual(expect.arrayContaining([
      '/api/events?type=agent.turn.started&order=desc&limit=400','/api/events?type=agent.turn.completed&order=desc&limit=500',
      '/api/events?type=agent.turn.failed&order=desc&limit=400','/api/events?type=agent.turn.phase&order=desc&limit=200',
      '/api/events?type=agent.turn.cancel_requested&order=desc&limit=50',
      '/api/events?type=wrapper.turn.started&order=desc&limit=150','/api/events?type=wrapper.turn.completed&order=desc&limit=200',
      '/api/events?type=wrapper.turn.failed&order=desc&limit=150',
      '/api/events?type=tool.started&order=desc&limit=200','/api/events?type=tool.executed&order=desc&limit=200',
      '/api/events?type=tool.failed&order=desc&limit=50',
    ]));
  });
  it('no ending page is smaller than its starts page, so every seeded start has its ending seeded too',async()=>{
    const {live,urls}=harness();
    await live.refresh();
    const limit=(type:string)=>Number(urls.find(url=>url.startsWith(`/api/events?type=${type}&`))!.split('limit=')[1]);
    for(const family of ['agent.turn','wrapper.turn'])
      for(const ending of ['completed','failed'])
        expect(limit(`${family}.${ending}`)).toBeGreaterThanOrEqual(limit(`${family}.started`));
  });
  it('a refresh asked for while one is running joins it instead of fetching again',async()=>{
    const {live,urls}=harness();
    await Promise.all([live.refresh(),live.refresh(),live.refresh()]);
    const once=urls.length;
    expect(urls.filter(url=>url==='/api/agents')).toHaveLength(1);
    await live.refresh();
    expect(urls.length).toBe(once*2);
  });
  it('focus and visibility refresh only when the last refresh is 15 s old; realtime events cover the rest',async()=>{
    let clock=now;
    const urls:string[]=[];
    const fetchJson=(async(url:string)=>{urls.push(url);return url==='/api/mentions'?{items:[]}:[];}) as unknown as <T>(url:string)=>Promise<T>;
    const win=new EventTarget() as unknown as Window;
    const doc=Object.assign(new EventTarget(),{visibilityState:'visible'}) as unknown as Document;
    const live=createCanvasLive({fetchJson,now:()=>clock,frame:cb=>cb(),win,doc,intervalMs:3_600_000});
    live.start();
    // Joins the refresh start() began: it fetches nothing more.
    await live.refresh();
    const agentsCalls=()=>urls.filter(url=>url==='/api/agents').length;
    expect(agentsCalls()).toBe(1);
    clock+=5_000;
    win.dispatchEvent(new Event('focus'));
    doc.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
    expect(agentsCalls()).toBe(1);
    clock+=15_000;
    win.dispatchEvent(new Event('focus'));
    doc.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(()=>expect(agentsCalls()).toBe(2));
    live.stop();
  });
});

describe('reseeding while the WebSocket is up or down',()=>{
  function timed(){
    const urls:string[]=[];
    const fetchJson=(async(url:string)=>{urls.push(url);return url==='/api/mentions'?{items:[]}:[];}) as unknown as <T>(url:string)=>Promise<T>;
    const win=new EventTarget() as unknown as Window;
    const doc=Object.assign(new EventTarget(),{visibilityState:'visible'}) as unknown as Document;
    const live=createCanvasLive({fetchJson,now:()=>Date.now(),frame:cb=>cb(),win,doc});
    const seeds=()=>urls.filter(url=>url==='/api/agents').length;
    return {live,win,doc,seeds};
  }
  afterEach(()=>{vi.useRealTimers();});

  it('reseeds every 30 s only while the socket is down',async()=>{
    vi.useFakeTimers();
    const {live,seeds}=timed();
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(seeds()).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(seeds()).toBe(2);
    live.stop();
  });

  it('while the socket is up realtime events carry the cards: no 30 s reseed, a safety reseed every 5 min',async()=>{
    vi.useFakeTimers();
    const {live,seeds}=timed();
    live.setConnected(true);
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(seeds()).toBe(1);
    await vi.advanceTimersByTimeAsync(4*60_000+59_000);
    expect(seeds()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seeds()).toBe(2);
    live.stop();
  });

  it('a reconnect reseeds once for the events missed meanwhile, and a drop goes back to the 30 s reseed',async()=>{
    vi.useFakeTimers();
    const {live,seeds}=timed();
    live.setConnected(true);
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    live.setConnected(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(seeds()).toBe(1);
    live.setConnected(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(seeds()).toBe(2);
    live.setConnected(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(seeds()).toBe(3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seeds()).toBe(3);
    live.stop();
  });

  it('with the socket up, focus and a return to the tab reseed only after 5 min',async()=>{
    vi.useFakeTimers();
    const {live,win,doc,seeds}=timed();
    live.setConnected(true);
    live.start();
    await vi.advanceTimersByTimeAsync(2*60_000);
    win.dispatchEvent(new Event('focus'));
    doc.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(seeds()).toBe(1);
    // Hidden through the 5 min safety tick, which skips a hidden page: only the return can reseed.
    (doc as unknown as {visibilityState:string}).visibilityState='hidden';
    await vi.advanceTimersByTimeAsync(3*60_000+30_000);
    expect(seeds()).toBe(1);
    (doc as unknown as {visibilityState:string}).visibilityState='visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(seeds()).toBe(2);
    live.stop();
  });

  it('setting the connection before start reseeds nothing extra',async()=>{
    vi.useFakeTimers();
    const {live,seeds}=timed();
    live.setConnected(false);
    live.setConnected(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(seeds()).toBe(0);
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(seeds()).toBe(1);
    live.stop();
  });
});

describe('agent signals between turn events (Ruling R13)',()=>{
  const running={'/api/agents':[{name:'Pom',desiredState:'RUNNING',runtimeState:'RUNNING'}]};
  const tool=(id:string,at:number,channelId='c1'):EventRow=>({id,type:'tool.executed',source:'agent:Pom',createdAt:at,channelId,payload:{tool:'shell',output:'synthetic tool output'}});

  it('seeds tool events, so a long tool-heavy turn reads working straight after seeding',async()=>{
    const {live,urls,flush}=harness({...running,'/api/events?type=agent.turn.started':[started('s1','Pom','c1',now-25*min)],'/api/events?type=tool.executed':[tool('t1',now-min)]});
    live.setCards([{channelId:'c1',agentNames:['Pom']}]);
    await live.refresh();
    flush();
    expect(urls).toContain('/api/events?type=tool.executed&order=desc&limit=200');
    expect(live.snapshot().get('c1')!.agents[0].state).toBe('working');
  });

  it('a refresh keeps a live tool signal newer than the seed, so the card does not flap back to quiet',async()=>{
    const {live,flush}=harness({...running,'/api/events?type=agent.turn.started':[started('s1','Pom','c1',now-25*min)]});
    live.setCards([{channelId:'c1',agentNames:['Pom']}]);
    await live.refresh();
    flush();
    expect(live.snapshot().get('c1')!.agents[0].state).toBe('quiet');
    live.ingest(tool('t1',now-min));
    flush();
    expect(live.snapshot().get('c1')!.agents[0].state).toBe('working');
    await live.refresh();
    flush();
    expect(live.snapshot().get('c1')!.agents[0].state).toBe('working');
  });

  it('a refresh keeps live turn events newer than a full seed page and drops older ones',async()=>{
    // The phase page is full (limit 200) and reaches back 10 minutes: a live start 2 minutes old is kept.
    const page=Array.from({length:200},(_,i)=>({id:`x${i}`,type:'agent.turn.phase',source:'agent:Other',createdAt:now-10*min+i,channelId:'elsewhere',payload:{}}));
    const {live,flush}=harness({...running,'/api/events?type=agent.turn.phase':page});
    live.setCards([{channelId:'c1',agentNames:['Pom']},{channelId:'c2',agentNames:['Pom']}]);
    live.ingest(started('s1','Pom','c1',now-2*min));
    // Older than the page reaches: the seed would hold its ending if it had one, so it is not kept.
    live.ingest(started('s2','Pom','c2',now-20*min));
    await live.refresh();
    flush();
    expect(live.snapshot().get('c1')!.agents[0].state).toBe('working');
    expect(live.snapshot().get('c2')!.agents[0].state).toBe('idle');
  });

  it('a failed seed page keeps every held event of its kind, however far another full page of that kind reaches',async()=>{
    // The phase page is full and reaches back 10 minutes, but the starts page failed: nothing vouches for the
    // starts, so a held start older than the phase page stays instead of being dropped.
    const page=Array.from({length:200},(_,i)=>({id:`x${i}`,type:'agent.turn.phase',source:'agent:Other',createdAt:now-10*min+i,channelId:'elsewhere',payload:{}}));
    const {live,flush}=harness({...running,'/api/events?type=agent.turn.phase':page,'/api/events?type=agent.turn.started':new Error('engine unavailable')});
    live.setCards([{channelId:'c2',agentNames:['Pom']}]);
    live.ingest(started('s2','Pom','c2',now-20*min));
    flush();
    const before=live.snapshot().get('c2')!.agents[0].state;
    expect(before).not.toBe('idle');
    await live.refresh();
    flush();
    expect(live.snapshot().get('c2')!.agents[0].state).toBe(before);
  });

  it('hundreds of tool events do not evict the turn start',async()=>{
    const {live,flush}=harness({...running,'/api/events?type=agent.turn.started':[started('s1','Pom','c1',now-25*min)]});
    live.setCards([{channelId:'c1',agentNames:['Pom']}]);
    await live.refresh();
    for(let i=0;i<450;i++)live.ingest(tool(`t${i}`,now-24*min+i*3000));
    flush();
    expect(live.snapshot().get('c1')!.agents[0]).toMatchObject({state:'working'});
  });

  it('a flood of progress phases does not evict the turn start',async()=>{
    const {live,flush}=harness({...running,'/api/events?type=agent.turn.started':[started('s1','Pom','c1',now-5*min)]});
    live.setCards([{channelId:'c1',agentNames:['Pom']}]);
    await live.refresh();
    for(let i=0;i<450;i++)live.ingest({id:`p${i}`,type:'agent.turn.phase',source:'agent:Pom',createdAt:now-4*min+i*100,channelId:'c1',payload:{triggerEventId:'m-other',phase:'thinking'}});
    flush();
    expect(live.snapshot().get('c1')!.agents[0]).toMatchObject({state:'working',since:now-5*min});
  });

  it('stores only the timestamp fields of a tool event, never its arguments or output',()=>{
    expect(toSignal(tool('t1',now-min))).toEqual({id:'t1',type:'tool.executed',source:'agent:Pom',channelId:'c1',createdAt:now-min});
  });
});

describe('nudgeMessage',()=>{
  it('targets the agent with a mention of its name',()=>{
    const message=nudgeMessage('c1','Pip','id-1');
    expect(message).toEqual({id:'id-1',channelId:'c1',text:'@Pip are you still on this? Please post a short status update.',
      mentions:[{kind:'AGENT',name:'Pip',start:0,end:4}],attachments:[],targetAgentName:'Pip'});
  });
});

describe('app calls and the clock',()=>{
  const call=(id:string,type:string,at:number):EventRow=>({id,type,source:'agent:Pom',createdAt:at,channelId:'c1',payload:{tool:'shell_run',args:{command:'node scripts/connections.mjs execute c1 GMAIL_SEND_EMAIL < a.json'},output:'SECRET-BODY'}});
  function clocked(skew:number){
    let clock=now+skew;
    const live=createCanvasLive({fetchJson:(async(url:string)=>url==='/api/mentions'?{items:[]}:[]) as unknown as <T>(url:string)=>Promise<T>,now:()=>clock,frame:cb=>cb()});
    live.setCards([{channelId:'c1',agentNames:['Pom']}]);
    return {live,advance:(ms:number)=>{clock+=ms;}};
  }
  it('a skewed browser clock does not flip a fresh call to failed',()=>{
    const {live}=clocked(60*min);
    live.ingest(call('a1','tool.started',now));
    expect(live.snapshot().get('c1')!.apps.apps[0]).toMatchObject({app:'gmail',running:true});
  });
  it('a running call flips after 10 minutes with no new events, on the refresh recompute',async()=>{
    const {live,advance}=clocked(-30*min);
    live.ingest(call('a1','tool.started',now));
    expect(live.snapshot().get('c1')!.apps.apps[0].running).toBe(true);
    advance(11*min);
    await live.refresh();
    expect(live.snapshot().get('c1')!.apps.apps[0]).toMatchObject({running:false,changes:1});
  });
  it('keeps no command or output in the pulse',()=>{
    const {live}=clocked(0);
    live.ingest(call('a1','tool.started',now));live.ingest(call('a2','tool.executed',now+1));
    expect(JSON.stringify([...live.snapshot()])).not.toMatch(/SECRET-BODY|connections\.mjs|a\.json/);
  });
});
