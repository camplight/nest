import {mkdirSync,readdirSync,readFileSync,realpathSync,statSync,type Dirent} from 'node:fs';
import {resolve,sep} from 'node:path';
import {Hono} from 'hono';
import {HTTPException} from 'hono/http-exception';
import {bodyLimit} from 'hono/body-limit';
import {parse as parseYaml} from 'yaml';
import {z} from 'zod';
import type {ProductDb} from '@nest/db';
import type {OrgOpsClient,ManagedEngineAgent} from '@nest/orgops-client';
import type {AgentManagementConfig} from './agent-management';
import {install} from '../../../scripts/community.mjs';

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

/**
 * `<workspace>/skills`, created when missing, for installing a Community package. The workspace
 * must exist on this host (Nest and the runner share a host) and the root must stay inside it.
 */
export function ensureWorkspaceSkillRoot(workspacePath:string):string {
  let workspace:string;
  try {workspace=realpathSync(workspacePath);} catch {return fail(503,'This agent’s workspace is not on the Nest host, so Community skills cannot be installed here. Install the package on the agent’s host instead.');}
  const existing=workspaceSkillRoot(workspace);
  if(existing)return existing;
  mkdirSync(resolve(workspace,'skills'),{mode:0o755});
  return workspaceSkillRoot(workspace)??fail(400,'Skill root escapes agent workspace');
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

type CatalogRow={name:string;manifest_json:string};
/** The latest release of every Community package, as the Skills card lists them. */
function communityCatalog(store:ProductDb):Map<string,{description:string}>{
  const rows=store.db.prepare('SELECT s.name,v.manifest_json FROM community_skills s JOIN community_versions v ON v.skill_name=s.name AND v.version=s.latest_version ORDER BY s.name').all() as CatalogRow[];
  return new Map(rows.map(row=>{let description='';try {const manifest=JSON.parse(row.manifest_json) as {description?:unknown};if(typeof manifest.description==='string')description=manifest.description;} catch {/* Listed without a description. */}return [row.name,{description}];}));
}
/** The latest release of a Community package in the download format, which `install` verifies. */
function communityBundle(store:ProductDb,name:string){
  const row=store.db.prepare('SELECT v.version,v.manifest_json,v.files_json,v.digest FROM community_skills s JOIN community_versions v ON v.skill_name=s.name AND v.version=s.latest_version WHERE s.name=?').get(name) as {version:string;manifest_json:string;files_json:string;digest:string}|undefined;
  return row?{schemaVersion:1,manifest:JSON.parse(row.manifest_json) as unknown,files:JSON.parse(row.files_json) as unknown,digest:row.digest}:null;
}

/** Whether `<workspace>/skills/<name>` holds a loadable skill. */
function workspaceHas(agent:ManagedEngineAgent,name:string):boolean {
  return listWorkspaceSkills(agent.workspacePath).some(s=>s.name===name);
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
    // Installed packages carry no marker; Nest owns the Community catalog, so a skill of a package's name counts as that package.
    const published=communityCatalog(store);
    const entry=(s:{name?:unknown;description?:unknown})=>({name:s.name as string,description:typeof s.description==='string'?s.description:'',enabled:enabled.has(s.name as string),...(s.name===APP_ACCESS_SKILL?{managed:'app-access' as const}:{})});
    // A shared skill of the same name wins at runtime, so it is listed only once, as shared.
    const written=listWorkspaceSkills(agent.workspacePath).filter(s=>!sharedNames.has(s.name)).map(s=>({...s,enabled:enabled.has(s.name)}));
    const installed=[...listed.filter(s=>published.has(s.name as string)).map(entry),...written.filter(s=>published.has(s.name))].map(s=>({...s,installed:true}));
    const missing=[...published].filter(([name])=>!installed.some(s=>s.name===name)).map(([name,{description}])=>({name,description,enabled:false,installed:false}));
    return {
      workspace:written.filter(s=>!published.has(s.name)),
      shared:listed.filter(s=>!published.has(s.name as string)).map(entry),
      // Every catalog package: installed ones with their switch, the rest install when turned on.
      community:[...installed,...missing].sort((a,b)=>a.name.localeCompare(b.name)),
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
    const community=listing.community.find(s=>s.name===skill);
    const inShared=listing.shared.some(s=>s.name===skill)||Boolean(community?.installed&&!workspaceHas(agent,skill));
    const source=inShared?'shared':listing.workspace.some(s=>s.name===skill)||community?.installed?'workspace':community?'community':fail(404,'Skill not found');
    await locks.run(agent.name,'Skills are being updated; retry shortly',async()=>{
      const guard=ownedBy(human.id,agent);
      if((source==='workspace'||source==='community')&&enabled){
        const settings=config??fail(503,'Turning on skills this agent wrote needs the Nest System agent. Ask an administrator to configure it.');
        const system=orgops.agentManagement(settings.engineToken,settings.agentName);
        const manager=await system.agent(settings.agentName);
        if(!manager||manager.id!==settings.agentId||manager.agentRole!=='SYSTEM')fail(503,'Turning on skills this agent wrote needs the Nest System agent with the SYSTEM role. Ask an administrator.');
        // Only this agent's engine-assigned workspace, never caller supplied paths.
        let root:string;
        if(source==='community'){
          // Installed from Nest's own catalog into this agent's workspace, verified as the CLI verifies a download.
          root=ensureWorkspaceSkillRoot(agent.workspacePath);
          const bundle=communityBundle(store,skill)??fail(404,'Skill not found');
          let installed:{version:string;digest:string};
          try {installed=install(bundle,root);}
          catch(error){return fail(409,`Could not install ${skill}: ${(error as Error).message}`);}
          // Recorded before enabling: the files stay if enabling fails, and a retry enables that copy.
          store.db.prepare('INSERT INTO product_audit(type,actor_id,payload_json,created_at) VALUES(?,?,?,?)').run('audit.agent.skill.installed',human.id,JSON.stringify({agentId:agent.id,skill,version:installed.version,digest:installed.digest}),Date.now());
        } else root=workspaceSkillRoot(agent.workspacePath)??fail(400,'Skill must exist inside agent workspace');
        workspaceSkillManifest(root,skill);
        await writeAgentSkills(system,name,{enable:[skill],preload:[skill],root},guard);
      } else if(source==='community'){
        fail(409,`${skill} is not installed for this agent`);
      } else {
        // Workspace skills keep their root when turned off, so turning one back on needs no new authority.
        await writeAgentSkills(asOwner(c.req.raw.headers),name,enabled?{enable:[skill]}:{disable:[skill]},guard);
      }
      store.db.prepare('INSERT INTO product_audit(type,actor_id,payload_json,created_at) VALUES(?,?,?,?)').run(enabled?'audit.agent.skill.enabled':'audit.agent.skill.disabled',human.id,JSON.stringify({agentId:agent.id,skill,source:source==='community'?'workspace':source}),Date.now());
    });
    const fresh=await owned(c);
    return c.json(await state(fresh.agent,c.req.raw.headers));
  });
  app.route('/api/agents',routes);
}
