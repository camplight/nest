import type {Hono} from 'hono';
import type {OrgOpsClient} from '@nest/orgops-client';
import type {DashboardActivity} from '@nest/schemas';

type TurnEvent={id:string;type:string;source:string;channelId?:string;createdAt:number;payload?:{triggerEventId?:unknown}};
type RunAgent={name:string;desiredState?:string;updatedAt?:number;runtimeState?:string;lastHeartbeatAt?:number|null};
type ActivityPage={limit:number;rows:TurnEvent[]};
const page=(type:string,limit:number)=>({type,limit,url:`/api/events?type=${type}&order=desc&limit=${limit}`});
/**
 * One page per exact type: the engine reads an exact type by index, while a type prefix scans every event
 * (seconds on a large database, and this is polled every 15 seconds). No ending page holds fewer rows than the
 * starts page, so none reaches less far back (turns start at least as often as they complete or fail): every listed
 * start's ending is listed too, even when the engine hides rows of chats the viewer cannot see and a full page comes
 * back short.
 */
export const ACTIVITY_PAGES=[page('agent.turn.started',400),page('agent.turn.completed',500),page('agent.turn.failed',400)];
const endings=new Set(['agent.turn.completed','agent.turn.failed']);
type ActivityChannel={id:string;name?:string;archivedAt?:number|null;metadata?:{nestFirstLook?:unknown}|null};
/** Runs in archived chats and in onboarding's hidden first-look working chats (metadata `nestFirstLook`) never show. */
export function dashboardActivity(pages:ActivityPage[],agents:RunAgent[],channels:ActivityChannel[],now=Date.now()):DashboardActivity {
  const allowed=new Map(channels.filter(c=>!c.archivedAt&&!c.metadata?.nestFirstLook).map(c=>[c.id,c]));
  const byName=new Map(agents.map(a=>[a.name,a]));
  const turns=new Map<string,DashboardActivity['runs'][number]>();
  const finished=new Set<string>();
  // A full page reaches back only to its oldest row. History is trusted only after the most recent of those
  // oldest rows (the full page that reaches back the least): a start older than that may have ended beyond a
  // full page of endings.
  const full=pages.filter(p=>p.rows.length>=p.limit&&p.rows.length>0);
  const limited=full.length>0;
  const boundary=Math.max(-Infinity,...full.map(p=>Math.min(...p.rows.map(e=>e.createdAt))));
  const events=pages.flatMap(p=>p.rows);
  for(const e of [...events].sort((a,b)=>a.createdAt-b.createdAt || Number(endings.has(a.type))-Number(endings.has(b.type)) || a.id.localeCompare(b.id))){
    if(e.createdAt<=boundary||!e.channelId||!allowed.has(e.channelId)||!e.source.startsWith('agent:'))continue;
    const agent=e.source.slice(6),trigger=e.payload?.triggerEventId;
    if(typeof trigger!=='string'||!trigger)continue;
    const key=JSON.stringify([agent,e.channelId,trigger]);
    if(endings.has(e.type)){finished.add(key);turns.delete(key);continue;}
    if(e.type!=='agent.turn.started'||finished.has(key))continue;
    // A subsequent turn supersedes an unterminated older turn in the same chat.
    for(const [id,run] of turns)if(run.agent===agent&&run.channelId===e.channelId)turns.delete(id);
    turns.set(key,{id:key,agent,channelId:e.channelId,channelName:allowed.get(e.channelId)!.name||'Conversation',startedAt:e.createdAt,state:'working'});
  }
  const runs=[...turns.values()].filter(run=>{
    const agent=byName.get(run.agent);
    const latestSignal=Math.max(run.startedAt,agent?.lastHeartbeatAt??0);
    run.state=now-latestSignal>120_000?'unconfirmed':'working';
    return !((agent?.desiredState==='STOPPED'||agent?.runtimeState==='CRASHED')&&typeof agent.updatedAt==='number'&&agent.updatedAt>=run.startedAt);
  }).sort((a,b)=>b.startedAt-a.startedAt||a.id.localeCompare(b.id));
  return {runs,limited,checkedAt:now};
}
export function registerDashboardActivityRoutes(app:Hono,orgops:OrgOpsClient){
  app.get('/api/dashboard/activity',async c=>{
    c.header('Cache-Control','private, no-store');
    const human=await orgops.currentHuman(c.req.raw.headers);
    if(!human)return c.json({error:'Unauthorized'},401);
    if(human.mustChangePassword)return c.json({error:'Complete password setup first'},403);
    try {
      const [pages,agents,channels]=await Promise.all([
        Promise.all(ACTIVITY_PAGES.map(async({url,limit})=>({limit,rows:await orgops.humanJson<TurnEvent[]>(url,c.req.raw.headers)}))),
        orgops.humanJson<RunAgent[]>('/api/agents',c.req.raw.headers),
        orgops.humanJson<ActivityChannel[]>('/api/channels',c.req.raw.headers),
      ]);
      return c.json(dashboardActivity(pages,agents,channels));
    }catch{return c.json({error:'Live activity is unavailable. Retry shortly.'},503);}
  });
}
