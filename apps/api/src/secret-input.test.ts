import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp as createEngine} from '../../../vendor/orgops/apps/api/src/app';
import {createOrgOpsClient} from '@nest/orgops-client';
import {createApp} from './app';

// The chat's inline secret form (spec 7.6) posts through the Nest gateway's engine forward; the unchanged engine
// decides who may write an agent's private secret.
describe('secret input form through the Nest gateway',()=>{
  let dir:string,engine:ReturnType<typeof createEngine>,product:ReturnType<typeof createApp>;
  let owner:Record<string,string>,member:Record<string,string>;
  const call=(path:string,headers:Record<string,string>,method='GET',body?:unknown)=>
    product.app.request(path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  const login=async(username:string)=>{
    const response=await call('/api/auth/login',{'content-type':'application/json'},'POST',{username,password:'password'});
    expect(response.status).toBe(200);
    return {'content-type':'application/json',cookie:response.headers.getSetCookie()[0]!.split(';')[0]!};
  };
  const rows=()=>engine.db.prepare('SELECT name,scope_type,scope_id FROM secrets WHERE name=?').all('SYNTHETIC_API_KEY');
  const form=(value:string)=>({name:'SYNTHETIC_API_KEY',scopeType:'private',scopeId:'Pip',value});

  beforeEach(async()=>{
    vi.stubEnv('ORGOPS_MASTER_KEY',Buffer.alloc(32,7).toString('base64'));
    dir=mkdtempSync(join(tmpdir(),'nest-secret-input-'));
    engine=createEngine({projectRoot:dir,dataDir:dir,dbPath:join(dir,'engine.sqlite'),adminUser:'owner',adminPass:'password',runnerToken:'runner-secret'});
    const client=createOrgOpsClient('http://engine',async(url,init)=>engine.app.fetch(new Request(url,init)));
    product=createApp({orgops:client,dbPath:join(dir,'product.sqlite'),connections:null});
    owner=await login('owner');
    await call('/api/models',owner,'POST',{id:'default-model',provider:'openrouter',modelName:'fixture-model',enabled:true});
    expect((await call('/api/agents',owner,'POST',{name:'Pip',modelId:'default-model',workspacePath:join(dir,'pip')})).status).toBe(201);
    const invited=await call('/api/humans/invite',owner,'POST',{username:'member',tempPassword:'password'});
    expect(invited.status).toBe(201);
    engine.db.prepare('UPDATE humans SET must_change_password=0 WHERE username=?').run('member');
    member=await login('member');
  });
  afterEach(()=>{vi.unstubAllEnvs();product.store.close();engine.db.close();rmSync(dir,{recursive:true,force:true});});

  it("stores the agent owner's value as the agent's private secret",async()=>{
    const saved=await call('/api/secrets',owner,'POST',form('synthetic-owner-value'));
    expect(saved.status).toBe(201);
    expect(await saved.text()).not.toContain('synthetic-owner-value');
    expect(rows()).toEqual([{name:'SYNTHETIC_API_KEY',scope_type:'private',scope_id:'Pip'}]);
    const env=await engine.app.request('/api/secrets/env',{headers:{'x-orgops-runner-token':'runner-secret','x-orgops-agent-name':'Pip'}});
    expect((await env.json() as Record<string,string>).SYNTHETIC_API_KEY).toBe('synthetic-owner-value');
  });

  it('refuses another member with 403 and stores nothing',async()=>{
    const refused=await call('/api/secrets',member,'POST',form('synthetic-member-value'));
    expect(refused.status).toBe(403);
    expect(rows()).toEqual([]);
  });

  it('refuses a request without a session',async()=>{
    expect((await call('/api/secrets',{'content-type':'application/json'},'POST',form('synthetic-anonymous-value'))).status).toBe(401);
    expect(rows()).toEqual([]);
  });

  // The agent Settings Secrets card lists, replaces and deletes through the same forward.
  it('lets only the owner of a private agent list, replace and delete its secrets through the gateway',async()=>{
    const ownerId=(await (await call('/api/auth/me',owner)).json() as {id:string}).id;
    expect((await call('/api/agents',owner,'POST',{name:'Vault',modelId:'default-model',workspacePath:join(dir,'vault'),visibility:'PRIVATE',ownerHumanId:ownerId})).status).toBe(201);
    const secret=(value:string)=>({name:'X_API_KEY',scopeType:'private',scopeId:'Vault',value});
    expect((await call('/api/secrets',owner,'POST',secret('synthetic-first'))).status).toBe(201);
    expect((await call('/api/secrets',owner,'POST',secret('synthetic-second'))).status).toBe(200);
    expect(engine.db.prepare("SELECT count(*) n FROM secrets WHERE scope_id='Vault'").get()).toEqual({n:1});
    const listed=await (await call('/api/secrets',owner)).text();
    expect(listed).not.toContain('synthetic-');
    const row=(JSON.parse(listed) as {id:string;name:string;scope_type:string;scope_id:string}[]).find(item=>item.scope_id==='Vault');
    expect(row).toMatchObject({name:'X_API_KEY',scope_type:'private',scope_id:'Vault'});
    expect(Object.keys(row!).sort()).toEqual(['created_at','id','name','scope_id','scope_type']);
    expect(((await (await call('/api/secrets',member)).json()) as {scope_id:string}[]).some(item=>item.scope_id==='Vault')).toBe(false);
    expect((await call('/api/secrets/'+row!.id,member,'DELETE')).status).toBe(403);
    expect((await call('/api/secrets/'+row!.id,owner,'DELETE')).status).toBe(200);
    expect(engine.db.prepare("SELECT count(*) n FROM secrets WHERE scope_id='Vault'").get()).toEqual({n:0});
  });
});
