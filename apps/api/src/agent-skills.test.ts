import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {existsSync,mkdtempSync,readFileSync,rmSync,mkdirSync,writeFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp as createEngine} from '../../../vendor/orgops/apps/api/src/app';
import {createOrgOpsClient} from '@nest/orgops-client';
import {createApp} from './app';
import {createAgentLocks} from './agent-skills';
import type {AgentManagementConfig} from './agent-management';

let dir:string,engine:ReturnType<typeof createEngine>,product:ReturnType<typeof createApp>,client:ReturnType<typeof createOrgOpsClient>,config:AgentManagementConfig;
let headers:Record<string,string>,ownerId:string,workspace:string;
const json={'content-type':'application/json'};
const call=(path:string,init:{method?:string;body?:unknown;headers?:Record<string,string>}={})=>product.app.request(path,{method:init.method??(init.body===undefined?'GET':'POST'),headers:init.headers??headers,...(init.body===undefined?{}:{body:JSON.stringify(init.body)})});
const skills=(name='Publisher',h=headers)=>call(`/api/agents/${encodeURIComponent(name)}/skills`,{headers:h});
const toggle=(skill:string,enabled:boolean,name='Publisher',h=headers)=>call(`/api/agents/${encodeURIComponent(name)}/skills/${skill}`,{method:'PUT',body:{enabled},headers:h});
const agent=async(name='Publisher')=>(await call(`/api/agents/${encodeURIComponent(name)}`)).json();
const writeSkill=(root:string,name:string,description:string)=>{mkdirSync(join(root,name),{recursive:true});writeFileSync(join(root,name,'SKILL.md'),`---\nname: ${name}\ndescription: ${description}\n---\nBody.`);};
const createAgent=(body:Record<string,unknown>)=>call('/api/agents',{body:{modelId:'openrouter:fixture-multimodal',assignedRunnerId:'fixture-runner',...body}});

beforeEach(async()=>{
 vi.stubEnv('ORGOPS_MASTER_KEY',Buffer.alloc(32,7).toString('base64'));
 vi.stubEnv('ORGOPS_SKILL_ROOTS','');
 dir=mkdtempSync(join(tmpdir(),'nest-agent-skills-'));
 writeSkill(join(dir,'skills'),'secrets','Manage secret keys.');
 writeSkill(join(dir,'skills'),'trello-cli','Trello from the shell.');
 writeSkill(join(dir,'skills'),'nest-connections','Use connected apps.');
 engine=createEngine({projectRoot:dir,dataDir:dir,dbPath:join(dir,'engine.sqlite'),adminUser:'owner',adminPass:'password',runnerToken:'runner-secret'});
 client=createOrgOpsClient('http://engine',async(url,init)=>engine.app.fetch(new Request(url,init)));
 product=createApp({orgops:client,dbPath:join(dir,'product.sqlite')});
 const login=await call('/api/auth/login',{body:{username:'owner',password:'password'},headers:json});
 headers={...json,cookie:login.headers.getSetCookie()[0].split(';')[0]};
 ownerId=(await (await call('/api/auth/me')).json()).id;
 await call('/api/models',{body:{id:'default-model',provider:'openrouter',modelName:'fixture-multimodal',enabled:true}});
 await call('/api/runners/register',{body:{existingRunnerId:'fixture-runner',displayName:'Fixture'},headers:{...json,'x-nest-runner-token':'runner-secret'}});
 const manager=await createAgent({name:'NestSystem',agentRole:'SYSTEM',modelId:'wrapped:none',workspacePath:join(dir,'manager'),mode:'WRAPPED',desiredState:'STOPPED'});
 expect(manager.status).toBe(201);
 config={agentName:'NestSystem',agentId:(await manager.json()).id,engineToken:'runner-secret',defaultModelId:'default-model',workspaceRoot:join(dir,'managed')};
 workspace=join(dir,'publisher');
 writeSkill(join(workspace,'skills'),'social-publisher','Publishes owner-approved Trello cards.');
 const created=await createAgent({name:'Publisher',description:'Publishes posts',ownerHumanId:ownerId,visibility:'PRIVATE',workspacePath:workspace});
 expect(created.status).toBe(201);
 product.store.close();product=createApp({orgops:client,dbPath:join(dir,'product.sqlite'),agentManagement:config});
});
afterEach(()=>{vi.unstubAllEnvs();product.store.close();engine.db.close();rmSync(dir,{recursive:true,force:true});});

it('lists the owner’s workspace and shared skills with App access marked as managed',async()=>{
 const response=await skills();
 expect(response.status).toBe(200);
 const body=await response.json();
 expect(body.workspace).toEqual([{name:'social-publisher',description:'Publishes owner-approved Trello cards.',enabled:false}]);
 expect(body.shared).toEqual(expect.arrayContaining([
  {name:'secrets',description:'Manage secret keys.',enabled:false},
  {name:'trello-cli',description:'Trello from the shell.',enabled:false},
  {name:'nest-connections',description:'Use connected apps.',enabled:false,managed:'app-access'},
 ]));
 expect(JSON.stringify(body)).not.toContain(dir);
});

it('treats a missing skills directory as no workspace skills',async()=>{
 expect((await createAgent({name:'Fresh',ownerHumanId:ownerId,visibility:'PRIVATE',workspacePath:join(dir,'fresh')})).status).toBe(201);
 expect((await (await skills('Fresh')).json()).workspace).toEqual([]);
});

it('treats a stray skills file in the workspace as no workspace skills',async()=>{
 mkdirSync(join(dir,'stray'));writeFileSync(join(dir,'stray','skills'),'not a directory');
 expect((await createAgent({name:'Stray',ownerHumanId:ownerId,visibility:'PRIVATE',workspacePath:join(dir,'stray')})).status).toBe(201);
 const response=await skills('Stray');
 expect(response.status).toBe(200);
 expect((await response.json()).workspace).toEqual([]);
});

it('shares one lock per agent name across skill writers and releases it after failures',async()=>{
 const locks=createAgentLocks();
 let release!:()=>void;
 const held=locks.run('Publisher','busy',()=>new Promise<void>(done=>{release=done;}));
 expect(locks.busy('publisher')).toBe(true);
 await expect(locks.run('PUBLISHER','Skills are being updated',async()=>1)).rejects.toMatchObject({status:409,message:'Skills are being updated'});
 expect(await locks.run('Other',`busy`,async()=>2)).toBe(2);
 release();await held;
 await expect(locks.run('Publisher','busy',async()=>{throw Error('engine down');})).rejects.toThrow('engine down');
 expect(locks.busy('Publisher')).toBe(false);
});

// Publishes through Nest's real Community route, so installs read the same stored package a download would.
const publishPackage=async(name:string,description:string)=>{
 const manifest={name,title:name,description,version:'1.0.0',category:'skill',license:'MIT',tags:[],runtimes:['orgops']};
 const files=[{path:'SKILL.md',content:`---\nname: ${name}\ndescription: ${description}\nlicense: MIT\n---\nFollow the steps in order and report what changed for the team.`},{path:'references/notes.md',content:'Synthetic notes.'}];
 const response=await call('/api/community/skills',{body:{schemaVersion:1,manifest,files}});
 expect(response.status).toBe(201);
};

it('lists every Community package: installed ones by where they live, the rest as not installed',async()=>{
 await publishPackage('trello-cli','Trello from the shell.');await publishPackage('weekly-pulse','Summarise the week for the team.');
 const body=await (await skills()).json();
 expect(body.community).toEqual([
  {name:'trello-cli',description:'Trello from the shell.',enabled:false,installed:true},
  {name:'weekly-pulse',description:'Summarise the week for the team.',enabled:false,installed:false},
 ]);
 expect(body.shared.map((s:{name:string})=>s.name)).not.toContain('trello-cli');
 const on=await toggle('trello-cli',true);
 expect(on.status).toBe(200);
 expect((await on.json()).community[0]).toEqual({name:'trello-cli',description:'Trello from the shell.',enabled:true,installed:true});
 expect(await agent()).toMatchObject({enabledSkills:['trello-cli'],additionalSkillRoots:[]});
});

it('installs a Community package into the agent’s workspace when turned on, and keeps it when turned off',async()=>{
 await publishPackage('weekly-pulse','Summarise the week for the team.');
 const before=await agent();
 const on=await toggle('weekly-pulse',true);
 expect(on.status).toBe(200);
 const body=await on.json();
 expect(body.community).toEqual([{name:'weekly-pulse',description:'Summarise the week for the team.',enabled:true,installed:true}]);
 expect(body.workspace.map((s:{name:string})=>s.name)).toEqual(['social-publisher']);
 expect(readFileSync(join(workspace,'skills','weekly-pulse','references','notes.md'),'utf8')).toBe('Synthetic notes.');
 const enabled=await agent();
 expect(enabled).toMatchObject({enabledSkills:['weekly-pulse'],alwaysPreloadedSkills:['weekly-pulse'],additionalSkillRoots:[join(workspace,'skills')]});
 for(const field of ['ownerHumanId','visibility','mode','agentRole','workspacePath','allowOutsideWorkspace','allowOwnerHumanSecrets'])expect(enabled[field]).toEqual(before[field]);
 const off=await toggle('weekly-pulse',false);
 expect(off.status).toBe(200);
 expect((await off.json()).community).toEqual([{name:'weekly-pulse',description:'Summarise the week for the team.',enabled:false,installed:true}]);
 expect(existsSync(join(workspace,'skills','weekly-pulse','SKILL.md'))).toBe(true);
 expect((await toggle('weekly-pulse',true)).status).toBe(200);
 const audit=product.store.db.prepare("SELECT type,payload_json FROM product_audit WHERE type LIKE 'audit.agent.skill.%' ORDER BY id").all() as any[];
 expect(audit.map(row=>row.type)).toEqual(['audit.agent.skill.installed','audit.agent.skill.enabled','audit.agent.skill.disabled','audit.agent.skill.enabled']);
 expect(JSON.parse(audit[0].payload_json)).toMatchObject({agentId:before.id,skill:'weekly-pulse',version:'1.0.0',digest:expect.stringMatching(/^[0-9a-f]{64}$/)});
});

it('creates the workspace skills folder for a first install',async()=>{
 rmSync(join(workspace,'skills'),{recursive:true,force:true});
 await publishPackage('weekly-pulse','Summarise the week for the team.');
 expect((await toggle('weekly-pulse',true)).status).toBe(200);
 expect(existsSync(join(workspace,'skills','weekly-pulse','SKILL.md'))).toBe(true);
});

it('installs nothing without System authority, over an existing folder or for a workspace on another host',async()=>{
 await publishPackage('weekly-pulse','Summarise the week for the team.');
 product.store.close();product=createApp({orgops:client,dbPath:join(dir,'product.sqlite')});
 expect((await toggle('weekly-pulse',true)).status).toBe(503);
 expect(existsSync(join(workspace,'skills','weekly-pulse'))).toBe(false);
 product.store.close();product=createApp({orgops:client,dbPath:join(dir,'product.sqlite'),agentManagement:config});
 mkdirSync(join(workspace,'skills','weekly-pulse'));writeFileSync(join(workspace,'skills','weekly-pulse','draft.txt'),'Not a skill.');
 const taken=await toggle('weekly-pulse',true);
 expect(taken.status).toBe(409);
 expect((await taken.json()).error).toContain('already installed');
 expect((await agent()).enabledSkills).toEqual([]);
 rmSync(workspace,{recursive:true,force:true});
 const away=await toggle('weekly-pulse',true);
 expect(away.status).toBe(503);
 expect((await away.json()).error).toContain('not on the Nest host');
});

it('toggles a shared skill as the owner and preserves other skills',async()=>{
 await call('/api/agents/Publisher',{method:'PATCH',body:{enabledSkills:['custom-kept'],alwaysPreloadedSkills:['custom-kept']}});
 const on=await toggle('secrets',true);
 expect(on.status).toBe(200);
 expect((await on.json()).shared.find((s:any)=>s.name==='secrets').enabled).toBe(true);
 expect(await agent()).toMatchObject({enabledSkills:['custom-kept','secrets'],alwaysPreloadedSkills:['custom-kept'],additionalSkillRoots:[]});
 expect((await toggle('secrets',false)).status).toBe(200);
 expect((await agent()).enabledSkills).toEqual(['custom-kept']);
 const audit=product.store.db.prepare("SELECT type,actor_id,payload_json FROM product_audit WHERE type LIKE 'audit.agent.skill.%' ORDER BY id").all() as any[];
 expect(audit.map(row=>row.type)).toEqual(['audit.agent.skill.enabled','audit.agent.skill.disabled']);
 expect(audit.every(row=>row.actor_id===ownerId&&JSON.parse(row.payload_json).source==='shared')).toBe(true);
});

it('turns a workspace skill on with System authority without changing privileges, and off while keeping the root',async()=>{
 const before=await agent();
 const on=await toggle('social-publisher',true);
 expect(on.status).toBe(200);
 expect((await on.json()).workspace).toEqual([{name:'social-publisher',description:'Publishes owner-approved Trello cards.',enabled:true}]);
 const enabled=await agent();
 expect(enabled).toMatchObject({enabledSkills:['social-publisher'],alwaysPreloadedSkills:['social-publisher'],additionalSkillRoots:[join(workspace,'skills')]});
 for(const field of ['ownerHumanId','visibility','mode','agentRole','workspacePath','allowOutsideWorkspace','allowOwnerHumanSecrets','modelId'])expect(enabled[field]).toEqual(before[field]);
 const off=await toggle('social-publisher',false);
 expect(off.status).toBe(200);
 expect((await off.json()).workspace[0].enabled).toBe(false);
 expect(await agent()).toMatchObject({enabledSkills:[],alwaysPreloadedSkills:[],additionalSkillRoots:[join(workspace,'skills')]});
 const audit=product.store.db.prepare("SELECT payload_json FROM product_audit WHERE type LIKE 'audit.agent.skill.%'").all() as any[];
 expect(audit.map(row=>JSON.parse(row.payload_json))).toEqual([{agentId:before.id,skill:'social-publisher',source:'workspace'},{agentId:before.id,skill:'social-publisher',source:'workspace'}]);
});

it('never follows skill directories or skill roots that leave the workspace',async()=>{
 writeSkill(join(dir,'outside'),'escape','Escaped skill.');
 symlinkSync(join(dir,'outside','escape'),join(workspace,'skills','escape'));
 expect((await (await skills()).json()).workspace.map((s:any)=>s.name)).toEqual(['social-publisher']);
 expect((await toggle('escape',true)).status).toBe(404);
 const linked=join(dir,'linked');mkdirSync(linked);
 symlinkSync(join(dir,'outside'),join(linked,'skills'));
 expect((await createAgent({name:'Linked',ownerHumanId:ownerId,visibility:'PRIVATE',workspacePath:linked})).status).toBe(201);
 expect((await (await skills('Linked')).json()).workspace).toEqual([]);
 expect((await toggle('escape',true,'Linked')).status).toBe(404);
 for(const name of ['Publisher','Linked'])expect(await agent(name)).toMatchObject({enabledSkills:[],additionalSkillRoots:[]});
});

it('refuses other people, public and wrapped agents',async()=>{
 await call('/api/humans/invite',{body:{username:'other',tempPassword:'password'}});
 engine.db.prepare("UPDATE humans SET must_change_password=0 WHERE username='other'").run();
 const login=await call('/api/auth/login',{body:{username:'other',password:'password'},headers:json});
 const other={...json,cookie:login.headers.getSetCookie()[0].split(';')[0]};
 expect((await skills('Publisher',other)).status).toBe(403);
 expect((await toggle('secrets',true,'Publisher',other)).status).toBe(403);
 expect((await createAgent({name:'Shared helper',ownerHumanId:ownerId,visibility:'PUBLIC',workspacePath:join(dir,'public')})).status).toBe(201);
 expect((await skills('Shared helper')).status).toBe(403);
 expect((await toggle('secrets',true,'NestSystem')).status).toBe(403);
 expect((await agent()).enabledSkills).toEqual([]);
});

it('hides System-only management tooling from owners unless it is already on',async()=>{
 writeSkill(join(dir,'skills'),'nest-management','Create agents for humans.');
 expect((await (await skills()).json()).shared.map((s:any)=>s.name)).not.toContain('nest-management');
 expect((await toggle('nest-management',true)).status).toBe(404);
 expect((await call('/api/agents/Publisher',{method:'PATCH',body:{enabledSkills:['nest-management']}})).ok).toBe(true);
 const listed=(await (await skills()).json()).shared.find((s:any)=>s.name==='nest-management');
 expect(listed).toEqual({name:'nest-management',description:'Create agents for humans.',enabled:true});
 expect((await toggle('nest-management',false)).status).toBe(200);
 expect((await agent()).enabledSkills).toEqual([]);
});

it('leaves the App access skill to App access',async()=>{
 const response=await toggle('nest-connections',true);
 expect(response.status).toBe(409);
 expect((await response.json()).error).toContain('App access');
 expect((await agent()).enabledSkills).toEqual([]);
});

it('keeps shared switches working when System authority is not configured or not granted',async()=>{
 product.store.close();product=createApp({orgops:client,dbPath:join(dir,'product.sqlite')});
 const missing=await toggle('social-publisher',true);
 expect(missing.status).toBe(503);
 expect((await missing.json()).error).toContain('System agent');
 expect((await toggle('trello-cli',true)).status).toBe(200);
 product.store.close();product=createApp({orgops:client,dbPath:join(dir,'product.sqlite'),agentManagement:config});
 await call('/api/agents/NestSystem',{method:'PATCH',body:{agentRole:'STANDARD'}});
 expect((await toggle('social-publisher',true)).status).toBe(503);
 expect(await agent()).toMatchObject({enabledSkills:['trello-cli'],additionalSkillRoots:[]});
});
