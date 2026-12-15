import {it,expect} from 'vitest';
import {ACTIVITY_PAGES,dashboardActivity as fromPages} from './dashboard-activity';
const channel={id:'chat',name:'Chat'};
const agent={name:'Builder'};
type Row=ReturnType<typeof event>;
/** Splits events into the pages the route reads, none of them full. */
const dashboardActivity=(events:Row[],...rest:any[])=>fromPages(ACTIVITY_PAGES.map(page=>({limit:page.limit,rows:events.filter(e=>e.type===page.type)})),...(rest as [any,any,any]));
const event=(type:string,createdAt:number,triggerEventId='trigger',channelId='chat')=>({id:type+createdAt,type,createdAt,source:'agent:Builder',channelId,payload:{triggerEventId}});
it('pairs completed and failed turns without confusing online agents with work',()=>{
 expect(dashboardActivity([], [agent],[channel]).runs).toEqual([]);
 const events=[event('agent.turn.started',10),event('agent.turn.completed',20),event('agent.turn.started',30,'next')];
 expect(dashboardActivity(events,[agent],[channel],40).runs).toEqual([expect.objectContaining({agent:'Builder',startedAt:30,state:'working'})]);
 expect(dashboardActivity([...events,event('agent.turn.failed',40,'next')],[agent],[channel],50).runs).toEqual([]);
});
it('preserves simultaneous chats and visible shared-agent turns',()=>{
 expect(dashboardActivity([event('agent.turn.started',10),event('agent.turn.started',20,'second','other')],[],[channel,{id:'other'}],30).runs).toHaveLength(2);
});
it('handles equal timestamps, stopped agents, archived and inaccessible chats',()=>{
 expect(dashboardActivity([event('agent.turn.completed',10),event('agent.turn.started',10)],[agent],[channel],20).runs).toEqual([]);
 expect(dashboardActivity([event('agent.turn.started',10)],[{...agent,desiredState:'STOPPED',updatedAt:11}],[channel],20).runs).toEqual([]);
 expect(dashboardActivity([event('agent.turn.started',10)],[agent],[{...channel,archivedAt:1}],20).runs).toEqual([]);
 expect(dashboardActivity([event('agent.turn.started',10)],[agent],[],20).runs).toEqual([]);
});
it('never shows a run in a hidden first-look working chat',()=>{
 expect(dashboardActivity([event('agent.turn.started',10)],[agent],[{...channel,metadata:{nestFirstLook:'setup'}}],20).runs).toEqual([]);
});
it('marks missing fresh telemetry instead of promising a stale run is working',()=>{
 expect(dashboardActivity([event('agent.turn.started',10)],[agent],[channel],200000).runs[0].state).toBe('unconfirmed');
 expect(dashboardActivity([event('agent.turn.started',10)],[{...agent,lastHeartbeatAt:199999}],[channel],200000).runs[0].state).toBe('working');
});
it('reads exact event types, which the engine finds by index, never a type prefix scan',()=>{
 expect(ACTIVITY_PAGES.map(page=>page.url)).toEqual([
  '/api/events?type=agent.turn.started&order=desc&limit=400',
  '/api/events?type=agent.turn.completed&order=desc&limit=500',
  '/api/events?type=agent.turn.failed&order=desc&limit=400',
 ]);
});
it('reads at least as many of each ending as of the starts, so a listed start has its ending in range',()=>{
 const [starts,...ends]=ACTIVITY_PAGES;
 for(const end of ends)expect(end.limit).toBeGreaterThanOrEqual(starts.limit);
});
it('marks bounded history and drops an ambiguous timestamp boundary',()=>{
 const rows=Array.from({length:400},(_,i)=>event('agent.turn.started',10,'trigger'+i));
 expect(fromPages([{limit:400,rows}],[agent],[channel],20)).toMatchObject({limited:true,runs:[]});
});
it('a full page of endings bounds the starts: an older start may have ended beyond it',()=>{
 const endings=Array.from({length:400},(_,i)=>event('agent.turn.completed',100+i,'done'+i));
 const pages=[{limit:400,rows:[event('agent.turn.started',50,'old'),event('agent.turn.started',300,'new')]},{limit:400,rows:endings},{limit:100,rows:[]}];
 expect(fromPages(pages,[agent],[channel],310)).toMatchObject({limited:true,runs:[expect.objectContaining({startedAt:300})]});
});
