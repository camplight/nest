import {readdirSync,readFileSync,realpathSync,statSync,type Dirent} from 'node:fs';
import {resolve,sep} from 'node:path';
import {Hono} from 'hono';
import {HTTPException} from 'hono/http-exception';
import {bodyLimit} from 'hono/body-limit';
import {parse as parseYaml} from 'yaml';
import {z} from 'zod';
import type {ProductDb} from '@nest/db';
import type {OrgOpsClient,ManagedEngineAgent} from '@nest/orgops-client';
import type {AgentManagementConfig} from './agent-management';

export const SKILL_NAME=/^[a-z0-9][a-z0-9-]{0,79}$/;
/** Installed with its credential by App access, never toggled directly. */
export const APP_ACCESS_SKILL='nest-connections';
// Nest's System-agent tooling: useless without a signed manager capability, so owners never see it unless it is already on.
const SYSTEM_ONLY_SKILLS=new Set(['nest-management']);
const MAX_MANIFEST_BYTES=256_000;
const fail=(status:400|403|404|409|503,message:string):never=>{throw new HTTPException(status,{message});};
const inside=(path:string,parent:string)=>path.startsWith(parent+sep);

/** Realpath of `<workspace>/skills`, null when the agent has not written any. Rejects a root that leaves the workspace. */
export function workspaceSkillRoot(workspacePath:string):string|null {
  let workspace:string,root:string;
  try {workspace=realpathSync(workspacePath);root=realpathSync(resolve(workspace,'skills'));}
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;}
  if(!inside(root,workspace))fail(400,'Skill root escapes agent workspace');
  return root;
}

/** The SKILL.md of one skill directly inside the validated root; links may not leave it. */
export function workspaceSkillManifest(root:string,name:string):string {
  if(!SKILL_NAME.test(name))fail(400,'Invalid skill name');
  try {
    const directory=realpathSync(resolve(root,name));
    const manifest=realpathSync(resolve(directory,'SKILL.md'));
    if(inside(directory,root)&&inside(manifest,directory)&&statSync(manifest).isFile())return manifest;
  } catch {/* Missing skills fail below. */}
  return fail(400,'Skill must exist inside agent workspace');
}

/** Agent-written skills the runner would load: frontmatter name equal to its real directory, and a description. */
export function listWorkspaceSkills(workspacePath:string):{name:string;description:string}[] {
  let root:string|null;
  try {root=workspaceSkillRoot(workspacePath);} catch {return [];}
  if(!root)return [];
  const skills:{name:string;description:string}[]=[];
  let entries:Dirent[];
  try {entries=readdirSync(root,{withFileTypes:true});} catch {return [];}
  for(const entry of entries){
    // The runner skips linked skill directories, so they are not offered either.
    if(!entry.isDirectory()||!SKILL_NAME.test(entry.name))continue;
    try {
      const manifest=workspaceSkillManifest(root,entry.name);
      if(statSync(manifest).size>MAX_MANIFEST_BYTES)continue;
      const frontmatter=readFileSync(manifest,'utf8').match(/^---\s*[\r\n]+([\s\S]*?)[\r\n]+---/);
      const meta=frontmatter?parseYaml(frontmatter[1]) as Record<string,unknown>|null:null;
      const description=typeof meta?.description==='string'?meta.description.trim():'';
      if(meta?.name===entry.name&&description)skills.push({name:entry.name,description});
    } catch {/* Unreadable or malformed skills are not offered. */}
  }
  return skills.sort((a,b)=>a.name.localeCompare(b.name));
}

type SkillEngine={agent:(name:string)=>Promise<ManagedEngineAgent|null>;configure:(name:string,settings:{enabledSkills:string[];alwaysPreloadedSkills:string[];additionalSkillRoots?:string[]})=>Promise<void>};
/** One lock per agent shared by every route that writes its skills or app-access credential, so their read-modify-write PATCHes cannot interleave. */
export type AgentLocks={busy(name:string):boolean;run<T>(name:string,busyMessage:string,work:()=>Promise<T>):Promise<T>};
export function createAgentLocks():AgentLocks{
  const held=new Set<string>();
  const key=(name:string)=>name.toLowerCase();
  return {
    busy:name=>held.has(key(name)),
    async run(name,busyMessage,work){
      const id=key(name);
      if(held.has(id))throw new HTTPException(409,{message:busyMessage});
      held.add(id);
      try {return await work();} finally {held.delete(id);}
    },
  };
}

export type SkillChange={enable?:string[];preload?:string[];disable?:string[];root?:string};

/**
 * Read-merge-write of an agent's skill lists. `guard` rechecks the engine agent
 * before the write and on read-back; other skills, preloads and roots are kept.
 * A root is only sent with System authority, since the engine treats it as an authority field.
 */
export async function writeAgentSkills(engine:SkillEngine,name:string,change:SkillChange,guard:(current:ManagedEngineAgent|null)=>void,beforeWrite?:()=>Promise<void>):Promise<ManagedEngineAgent> {
  const current=await engine.agent(name);
  guard(current);
  const removed=new Set(change.disable??[]);
  const enabled=[...new Set([...current!.enabledSkills??[],...change.enable??[]])].filter(s=>!removed.has(s));
  const preload=[...new Set([...current!.alwaysPreloadedSkills??[],...change.preload??[]])].filter(s=>!removed.has(s));
  const roots=[...new Set([...current!.additionalSkillRoots??[],...change.root?[change.root]:[]])];
  await beforeWrite?.();
  await engine.configure(name,{enabledSkills:enabled,alwaysPreloadedSkills:preload,...(change.root?{additionalSkillRoots:roots}:{})});
  const confirmed=await engine.agent(name);
  guard(confirmed);
  if(!confirmed||confirmed.id!==current!.id||!enabled.every(s=>confirmed.enabledSkills?.includes(s))||!preload.every(s=>confirmed.alwaysPreloadedSkills?.includes(s))||
    [...removed].some(s=>confirmed.enabledSkills?.includes(s))||(change.root&&!confirmed.additionalSkillRoots?.includes(change.root)))throw Error('Skill read-back failed');
  return confirmed;
}

/**
 * Owner skill switches for a private native agent. Shared skills and turning a
 * workspace skill off use the owner's own engine session. Turning a workspace
 * skill on also adds `<workspace>/skills` as a root, which needs the System agent.
 */
export function registerAgentSkillRoutes(app:Hono,{orgops,store,config,locks=createAgentLocks()}:{orgops:OrgOpsClient;store:ProductDb;config?:AgentManagementConfig;locks?:AgentLocks}) {
  const routes=new Hono();
  routes.onError((error,c)=>error instanceof HTTPException?c.json({error:error.message},error.status):c.json({error:'Skills could not be updated. Reload to see the current settings and retry.'},502));
  const asOwner=(headers:Headers):SkillEngine=>({
    async agent(name){
      const response=await orgops.humanRequest(`/api/agents/${encodeURIComponent(name)}`,headers);
      if(response.status===403||response.status===404)return null;
      if(!response.ok)throw Error('Agent unavailable');
      return response.json() as Promise<ManagedEngineAgent>;
    },
    async configure(name,settings){
      const response=await orgops.humanRequest(`/api/agents/${encodeURIComponent(name)}`,headers,'PATCH',settings);
      if(!response.ok)throw Error('Could not configure agent skills');
    },
  });
  const ownedBy=(owner:string,expected?:ManagedEngineAgent)=>(agent:ManagedEngineAgent|null)=>{
    if(!agent||agent.ownerHumanId!==owner||agent.visibility!=='PRIVATE'||agent.mode==='WRAPPED'||(expected&&(agent.id!==expected.id||agent.workspacePath!==expected.workspacePath)))fail(403,'Only the owner of this private agent can change its skills');
  };
  async function owned(c:{req:{raw:Request;param:(key:'name')=>string}}) {
    const human=await orgops.currentHuman(c.req.raw.headers);
    if(!human)throw new HTTPException(401,{message:'Sign in to manage skills'});
    if(human.mustChangePassword)fail(403,'Complete password setup first');
    const name=c.req.param('name');
    const agent=await asOwner(c.req.raw.headers).agent(name);
    ownedBy(human.id)(agent);
    return {human,name,agent:agent!};
  }
  async function state(agent:ManagedEngineAgent,headers:Headers) {
    const response=await orgops.humanRequest('/api/skills',headers);
    if(!response.ok)throw Error('Skills unavailable');
    const catalog=(await response.json() as {name?:unknown;description?:unknown}[]).filter(s=>typeof s.name==='string'&&SKILL_NAME.test(s.name));
    const enabled=new Set(agent.enabledSkills??[]);
    const listed=catalog.filter(s=>!SYSTEM_ONLY_SKILLS.has(s.name as string)||enabled.has(s.name as string));
    const sharedNames=new Set(catalog.map(s=>s.name as string));
    // Community packages install into a shared root without a marker; Nest owns the catalog, so match by name.
    const published=new Set((store.db.prepare('SELECT name FROM community_skills').all() as {name:string}[]).map(row=>row.name));
    const entry=(s:{name?:unknown;description?:unknown})=>({name:s.name as string,description:typeof s.description==='string'?s.description:'',enabled:enabled.has(s.name as string),...(s.name===APP_ACCESS_SKILL?{managed:'app-access' as const}:{})});
    return {
      // A shared skill of the same name wins at runtime, so it is listed only once, as shared.
      workspace:listWorkspaceSkills(agent.workspacePath).filter(s=>!sharedNames.has(s.name)).map(s=>({...s,enabled:enabled.has(s.name)})),
      shared:listed.filter(s=>!published.has(s.name as string)).map(entry),
      community:listed.filter(s=>published.has(s.name as string)).map(entry),
    };
  }
  routes.get('/:name/skills',async c=>{
    c.header('Cache-Control','no-store');
    const {agent}=await owned(c);
    return c.json(await state(agent,c.req.raw.headers));
  });
  const toggle=z.object({enabled:z.boolean()}).strict();
  routes.put('/:name/skills/:skill',bodyLimit({maxSize:1024,onError:c=>c.json({error:'Request too large'},413)}),async c=>{
    c.header('Cache-Control','no-store');
    if(!c.req.header('content-type')?.startsWith('application/json'))return c.json({error:'Use application/json'},415);
    const parsed=toggle.safeParse(await c.req.json().catch(()=>null));
    if(!parsed.success)fail(400,'Send {"enabled": true} or {"enabled": false}');
    const enabled=parsed.data!.enabled;
    const skill=c.req.param('skill');
    const {human,name,agent}=await owned(c);
    if(skill===APP_ACCESS_SKILL)fail(409,'App access manages this skill. Turn it on or off in Connected apps.');
    const listing=await state(agent,c.req.raw.headers);
    const source=listing.shared.some(s=>s.name===skill)||listing.community.some(s=>s.name===skill)?'shared':listing.workspace.some(s=>s.name===skill)?'workspace':fail(404,'Skill not found');
    await locks.run(agent.name,'Skills are being updated; retry shortly',async()=>{
      const guard=ownedBy(human.id,agent);
      if(source==='workspace'&&enabled){
        const settings=config??fail(503,'Turning on skills this agent wrote needs the Nest System agent. Ask an administrator to configure it.');
        const system=orgops.agentManagement(settings.engineToken,settings.agentName);
        const manager=await system.agent(settings.agentName);
        if(!manager||manager.id!==settings.agentId||manager.agentRole!=='SYSTEM')fail(503,'Turning on skills this agent wrote needs the Nest System agent with the SYSTEM role. Ask an administrator.');
        // Only this agent's engine-assigned workspace, never caller supplied paths.
        const root=workspaceSkillRoot(agent.workspacePath)??fail(400,'Skill must exist inside agent workspace');
        workspaceSkillManifest(root,skill);
        await writeAgentSkills(system,name,{enable:[skill],preload:[skill],root},guard);
      } else {
        // Workspace skills keep their root when turned off, so turning one back on needs no new authority.
        await writeAgentSkills(asOwner(c.req.raw.headers),name,enabled?{enable:[skill]}:{disable:[skill]},guard);
      }
      store.db.prepare('INSERT INTO product_audit(type,actor_id,payload_json,created_at) VALUES(?,?,?,?)').run(enabled?'audit.agent.skill.enabled':'audit.agent.skill.disabled',human.id,JSON.stringify({agentId:agent.id,skill,source}),Date.now());
    });
    const fresh=await owned(c);
    return c.json(await state(fresh.agent,c.req.raw.headers));
  });
  app.route('/api/agents',routes);
}
