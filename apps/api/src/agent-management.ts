import {defaultModelReference} from '@nest/orgops-client';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {z} from 'zod';
import {Hono} from 'hono';
import {HTTPException} from 'hono/http-exception';
import {bodyLimit} from 'hono/body-limit';
import {ManagedAgentInput,ProjectMemberSchema} from '@nest/schemas';
import type {ProductDb} from '@nest/db';
import type {OrgOpsClient, ManagedEngineAgent} from '@nest/orgops-client';
import {APP_ACCESS_SKILL,SKILL_NAME,createAgentLocks,type AgentLocks,workspaceSkillManifest,workspaceSkillRoot,writeAgentSkills} from './agent-skills';
import {verifyManagementCapability} from '../../../skills/nest-management/scripts/capability.mjs';
export type AgentManagementConfig = {agentName:string;agentId:string;engineToken:string;defaultModelId:string;workspaceRoot:string};

/** Explicitly enabled creation and owner-scoped lookup for a trusted wrapped manager. */
export function registerAgentManagementRoutes(app:Hono,{orgops,store,config,locks=createAgentLocks()}:{orgops:OrgOpsClient;store:ProductDb;config?:AgentManagementConfig;locks?:AgentLocks}) {
  const routes=new Hono();
  const creating=new Set<string>();
  const fail=(status:400|401|403|404|409|503,message:string):never=>{throw new HTTPException(status,{message});};
  routes.onError((error,c)=>error instanceof HTTPException ? c.json({error:error.message},error.status) : c.json({error:c.req.method==='PATCH'?'Agent update could not be confirmed. Check agent settings.':c.req.path.includes('/project/members')?'Project membership could not be confirmed. Check members and retry the same invitation.':'Agent creation could not be confirmed. Retry the same name and instructions to recover; do not choose a new name.'},502));
  routes.use('*',bodyLimit({maxSize:32000,onError:c=>c.json({error:'Request too large'},413)}));
  routes.use('*',async(c,next)=>{c.header('Cache-Control','no-store');await next();});
  async function requestContext(authorization:string|undefined) {
    const settings=config??fail(503,'Agent management is not configured');
    const token=authorization?.startsWith('Bearer ')?authorization.slice(7):'';
    const claims=verifyManagementCapability(token,settings.engineToken,settings.agentName)??fail(401,'Agent management capability is missing or revoked');
    const engine=orgops.agentManagement(settings.engineToken,settings.agentName);
    const current=await engine.context(claims);
    const {manager,channel,event}=current;
    const owner=current.humans?.find(h=>event?.source===`human:${h.username}`);
    if (!manager || manager.id!==settings.agentId || manager.mode!=='WRAPPED' ||
      !channel || channel.archivedAt || !event || event.id!==claims.triggerEventId ||
      event.channelId!==channel.id || event.type!=='message.created' || !owner || owner.mustChangePassword ||
      (event.payload.targetAgentName && event.payload.targetAgentName!==settings.agentName) ||
      !channel.participants.some(p=>p.subscriberType==='AGENT'&&p.subscriberId===manager.name) ||
      !channel.participants.some(p=>p.subscriberType==='HUMAN'&&p.subscriberId===owner.username))
      fail(403,'Agent management requires the current human request in this manager’s conversation');
    return {claims,engine,owner:owner!,settings,manager:manager!,channel:channel!,humans:current.humans??[],models:current.models,runners:current.runners};
  }
  async function context(authorization:string|undefined) {
    const ctx=await requestContext(authorization);
    if(ctx.manager.agentRole!=='SYSTEM')fail(403,'Agent creation requires an operator to grant the configured manager the SYSTEM role');
    const model={reference:defaultModelReference(ctx.settings.defaultModelId,ctx.models)??fail(503,'No enabled default model is configured')};
    // Execution context is required for creation, not for project membership.
    const assignedRunner=ctx.runners?.find(r=>r.id===ctx.manager.assignedRunnerId&&r.online)??fail(503,'The manager’s runner is unavailable');
    return {...ctx,model,runner:assignedRunner};
  }
  function projectFor(ctx:Awaited<ReturnType<typeof requestContext>>) {
    const project=store.projects.projects(ctx.owner.id).find(project=>project.channelId===ctx.channel.id&&project.collaboration==='team');
    if(!project||ctx.channel.ownerHumanId!==ctx.owner.id)fail(403,'Project invitations require the requesting owner in a team project');
    return project!;
  }
  const projectInfo=(project:ReturnType<typeof projectFor>)=>({id:project.id,name:project.name,url:`/?view=projects&project=${encodeURIComponent(project.id)}&tab=chat`});
  routes.get('/project/members',async c=>{
    const ctx=await requestContext(c.req.header('authorization'));
    const project=projectFor(ctx);
    const agents=await ctx.engine.agents();
    const availableMembers=[...ctx.humans.map(h=>({subscriberType:'HUMAN' as const,subscriberId:h.username})),...(agents??[]).filter(a=>a.visibility==='PUBLIC'||a.ownerHumanId===ctx.owner.id).map(a=>({subscriberType:'AGENT' as const,subscriberId:a.name}))];
    const fresh=await requestContext(c.req.header('authorization'));projectFor(fresh);
    return c.json({project:projectInfo(project),members:fresh.channel.participants,availableMembers});
  });
  routes.post('/project/members',async c=>{
    if(!c.req.header('content-type')?.startsWith('application/json'))return c.json({error:'Use application/json'},415);
    const parsed=ProjectMemberSchema.safeParse(await c.req.json().catch(()=>null));
    if(!parsed.success)fail(400,'Provide one exact HUMAN or AGENT identity from project-members');
    const member=parsed.data!;
    const ctx=await requestContext(c.req.header('authorization'));const project=projectFor(ctx);
    const agent=member.subscriberType==='AGENT'?await ctx.engine.agent(member.subscriberId):null;
    if(member.subscriberType==='HUMAN'?!ctx.humans.some(h=>h.username===member.subscriberId):!agent||(agent.visibility!=='PUBLIC'&&agent.ownerHumanId!==ctx.owner.id))fail(400,'Choose an existing person or an available agent');
    const fresh=await requestContext(c.req.header('authorization'));const currentProject=projectFor(fresh);
    if(currentProject.id!==project.id||fresh.owner.id!==ctx.owner.id)fail(403,'Project invitations require the requesting owner in a team project');
    if(member.subscriberType==='HUMAN'&&!fresh.humans.some(h=>h.username===member.subscriberId))fail(400,'Choose an existing person or an available agent');
    if(member.subscriberType==='AGENT'){
      const currentAgent=await fresh.engine.agent(member.subscriberId);
      if(!currentAgent||(currentAgent.visibility!=='PUBLIC'&&currentAgent.ownerHumanId!==fresh.owner.id))fail(400,'Choose an existing person or an available agent');
    }
    const alreadyMember=fresh.channel.participants.some(p=>p.subscriberType===member.subscriberType&&p.subscriberId===member.subscriberId);
    if(!alreadyMember){
      store.db.prepare('INSERT INTO product_audit(type,actor_id,payload_json,created_at) VALUES(?,?,?,?)').run('audit.project.member.invitation.requested',ctx.owner.id,JSON.stringify({projectId:project.id,managerId:ctx.settings.agentId,triggerEventId:ctx.claims.triggerEventId,...member}),Date.now());
      try{await fresh.engine.subscribe(fresh.channel.id,member);}catch{/* Reconcile a subscription that may already have committed. */}
      const confirmed=await requestContext(c.req.header('authorization'));projectFor(confirmed);
      if(!confirmed.channel.participants.some(p=>p.subscriberType===member.subscriberType&&p.subscriberId===member.subscriberId))return c.json({error:'Project membership could not be confirmed. Check members and retry the same invitation.'},502);
      store.db.prepare('INSERT INTO product_audit(type,actor_id,payload_json,created_at) VALUES(?,?,?,?)').run('audit.project.member.invited',ctx.owner.id,JSON.stringify({projectId:project.id,managerId:ctx.settings.agentId,triggerEventId:ctx.claims.triggerEventId,...member}),Date.now());
    }
    return c.json({project:projectInfo(project),member,alreadyMember});
  });
  const publicAgent=(a:ManagedEngineAgent)=>({id:a.id,name:a.name,modelId:a.modelId,visibility:a.visibility,enabledSkills:a.enabledSkills??[],alwaysPreloadedSkills:a.alwaysPreloadedSkills??[],settingsUrl:`/?view=agents&agent=${encodeURIComponent(a.name)}`});
  routes.get('/context',async c=>{
    const ctx=await context(c.req.header('authorization'));
    return c.json({requester:ctx.owner.username,model:ctx.model.reference,operations:['agents:create','agents:get-owned','agents:update','projects:members:list','projects:members:add']});
  });
  routes.get('/agents/:name',async c=>{
    const ctx=await context(c.req.header('authorization'));
    const agent=await ctx.engine.agent(c.req.param('name'));
    if(!agent||agent.ownerHumanId!==ctx.owner.id||agent.visibility!=='PRIVATE')fail(404,'No private agent with that name was found for this requester');
    // Revalidate after the lookup as membership or the manager may have changed.
    const fresh=await context(c.req.header('authorization'));
    if(fresh.owner.id!==ctx.owner.id)fail(403,'The requesting owner changed');
    return c.json({agent:publicAgent(agent!),existing:true});
  });
  const profileInput=ManagedAgentInput.omit({name:true}).partial().strict();
  routes.patch('/agents/:name',async c=>{
    if(!c.req.header('content-type')?.startsWith('application/json'))return c.json({error:'Use application/json'},415);
    const parsed=profileInput.safeParse(await c.req.json().catch(()=>null));
    if(!parsed.success||!Object.keys(parsed.data).length)return c.json({error:'Provide description or systemInstructions'},400);
    const profile=parsed.data;
    const name=c.req.param('name');
    const authorization=c.req.header('authorization');
    const ctx=await requestContext(authorization);
    if(ctx.manager.agentRole!=='SYSTEM')fail(403,'Agent updates require the SYSTEM role');
    const owned=(a:ManagedEngineAgent|null)=>{
      if(!a||a.ownerHumanId!==ctx.owner.id||a.visibility!=='PRIVATE'||a.mode!=='CLASSIC'||a.agentRole!=='STANDARD'||a.allowOutsideWorkspace||a.allowOwnerHumanSecrets)
        return fail(404,'No eligible private agent found');
      return a;
    };
    const target=owned(await ctx.engine.agent(name));
    return locks.run(target.name,'Agent update already running',async()=>{
      const fresh=await requestContext(authorization);
      if(fresh.manager.agentRole!=='SYSTEM'||fresh.owner.id!==ctx.owner.id)fail(403,'Agent management context changed');
      if(owned(await fresh.engine.agent(name)).id!==target.id)fail(409,'Agent changed');
      await fresh.engine.updateProfile(name,profile);
      const updated=owned(await fresh.engine.agent(name));
      if(updated.id!==target.id||Object.entries(profile).some(([key,value])=>updated[key as keyof typeof profile]!==value))
        fail(409,'Agent update could not be confirmed');
      store.db.prepare('INSERT INTO product_audit(type,actor_id,payload_json,created_at) VALUES(?,?,?,?)').run('audit.agent.management.updated',ctx.owner.id,JSON.stringify({managerId:ctx.manager.id,agentId:target.id,triggerEventId:ctx.claims.triggerEventId,fields:Object.keys(profile)}),Date.now());
      return c.json({agent:publicAgent(updated),updatedFields:Object.keys(profile)});
    });
  });
  // Owner-authorized setup only: never change grants, read secret values, start
  // publishing, accept arbitrary filesystem roots, or edit runtime privileges.
  const setupInput=z.object({skills:z.array(z.string().regex(SKILL_NAME)).max(20).default([]),enableGrantedConnections:z.boolean().default(false)}).strict();
  routes.post('/agents/:name/setup',async c=>{
    if(!c.req.header('content-type')?.startsWith('application/json'))return c.json({error:'Use application/json'},415);
    const parsed=setupInput.safeParse(await c.req.json().catch(()=>null));
    if(!parsed.success)fail(400,'Invalid agent setup');
    const ctx=await requestContext(c.req.header('authorization'));
    if(ctx.manager.agentRole!=='SYSTEM')fail(403,'Agent setup requires the configured manager SYSTEM role');
    const name=c.req.param('name');
    const agent=await ctx.engine.agent(name);
    if(!agent||agent.ownerHumanId!==ctx.owner.id||agent.visibility!=='PRIVATE'||agent.mode!=='CLASSIC')fail(403,'Private native owned agent required');
    return locks.run(agent!.name,'Agent setup already running',async()=>{
    let tokenId:string|undefined;
    try {
      const input=parsed.data!;
      const enable:string[]=[];
      let root:string|undefined;
      if(input.skills.length){
        // Only this agent's engine-assigned workspace, never caller supplied paths.
        root=workspaceSkillRoot(agent!.workspacePath)??fail(400,'Skill must exist inside agent workspace');
        for(const skill of input.skills){workspaceSkillManifest(root!,skill);enable.push(skill);}
      }
      if(input.enableGrantedConnections){
        const grants=store.db.prepare('SELECT g.tools_json FROM product_connection_grants g JOIN product_connections c ON c.id=g.connection_id WHERE g.agent_id=? AND g.owner_id=? AND c.owner_id=? AND c.revoked_at IS NULL').all(agent!.id,ctx.owner.id,ctx.owner.id) as {tools_json:string}[];
        if(!grants.some(g=>JSON.parse(g.tools_json).length))fail(409,'No saved tool grants for this agent');
        enable.push(APP_ACCESS_SKILL);
      }
      const fresh=await requestContext(c.req.header('authorization'));
      if(fresh.manager.agentRole!=='SYSTEM')fail(403,'Agent setup requires the configured manager SYSTEM role');
      if(fresh.owner.id!==ctx.owner.id)fail(403,'Agent ownership changed');
      // Shared with owner skill switches; keeps settings written while validation was in flight.
      const confirmed=await writeAgentSkills(fresh.engine,name,{enable,preload:enable,root},current=>{
        if(!current||current.id!==agent!.id||current.ownerHumanId!==ctx.owner.id||current.visibility!=='PRIVATE'||current.mode!=='CLASSIC'||current.workspacePath!==agent!.workspacePath)fail(403,'Agent ownership changed');
      },async()=>{
        if(!input.enableGrantedConnections)return;
        const value='nest_connection_'+randomBytes(32).toString('hex');
        tokenId=randomUUID();
        store.db.prepare('INSERT INTO product_connection_tokens(id,token_hash,agent_id,agent_name,owner_id,channel_id,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?)').run(tokenId,createHash('sha256').update(value).digest('hex'),agent!.id,name,ctx.owner.id,'',Date.now()+30*86400_000,Date.now());
        await fresh.engine.installConnectionCredential(name,value);
      });
      if(tokenId)store.db.prepare('UPDATE product_connection_tokens SET revoked_at=? WHERE agent_id=? AND owner_id=? AND id!=? AND revoked_at IS NULL').run(Date.now(),agent!.id,ctx.owner.id,tokenId);
      store.db.prepare('INSERT INTO product_audit(type,actor_id,payload_json,created_at) VALUES(?,?,?,?)').run('audit.agent.management.setup',ctx.owner.id,JSON.stringify({agentId:agent!.id,skills:input.skills,connectionsEnabled:input.enableGrantedConnections,triggerEventId:ctx.claims.triggerEventId}),Date.now());
      return c.json({agent:publicAgent(confirmed),enabledSkills:confirmed.enabledSkills,alwaysPreloadedSkills:confirmed.alwaysPreloadedSkills,connectionsEnabled:input.enableGrantedConnections});
    } catch(error){
      // Marked like a failed automatic attempt: a failed setup is not the owner's choice to manage app access.
      if(tokenId){const now=Date.now();store.db.prepare('UPDATE product_connection_tokens SET revoked_at=?,auto_failed_at=? WHERE id=?').run(now,now,tokenId);}
      throw error;
    }
    });
  });
  routes.post('/agents',async c=>{
    if(!c.req.header('content-type')?.startsWith('application/json'))return c.json({error:'Use application/json'},415);
    const ctx=await context(c.req.header('authorization'));
    const parsed=ManagedAgentInput.safeParse(await c.req.json().catch(()=>null));
    if(!parsed.success)fail(400,'Provide an agent name, description and instructions; other fields are not accepted');
    const input=parsed.data!;
    const fingerprint=createHash('sha256').update(ctx.claims.triggerEventId+'\0'+input.name).digest('hex');
    const workspacePath=resolve(ctx.settings.workspaceRoot,ctx.owner.id,fingerprint);
    const matches=(a:ManagedEngineAgent)=>a.ownerHumanId===ctx.owner.id&&a.visibility==='PRIVATE'&&a.mode==='CLASSIC'&&a.workspacePath===workspacePath&&a.modelId===ctx.model.reference&&a.description===input.description&&a.systemInstructions===input.systemInstructions&&!a.allowOutsideWorkspace&&!a.allowOwnerHumanSecrets;
    const existing=await ctx.engine.agent(input.name);
    if(existing){if(!matches(existing))fail(409,'That agent name already exists. Its settings were kept.');return c.json({agent:publicAgent(existing),recovered:true});}
    if(creating.has(input.name))fail(409,'Agent creation is in progress. Retry the same request.');
    creating.add(input.name);
    try {
      // Recheck signed request, current membership, identity, model and runner after lookups.
      const fresh=await context(c.req.header('authorization'));
      if(fresh.owner.id!==ctx.owner.id||fresh.model.reference!==ctx.model.reference||fresh.runner.id!==ctx.runner.id)fail(409,'Agent management context changed; retry');
      let response:Response|undefined;
      try {
        response=await ctx.engine.create({...input,modelId:ctx.model.reference,workspacePath,assignedRunnerId:ctx.runner.id,ownerHumanId:ctx.owner.id,visibility:'PRIVATE',mode:'CLASSIC',desiredState:'RUNNING',runtimeState:'STOPPED',enabledSkills:[],alwaysPreloadedSkills:[],allowOutsideWorkspace:false,allowOwnerHumanSecrets:false});
      } catch { /* A timed-out POST may already have succeeded. Reconcile by unique name and exact workspace. */ }
      const created=await ctx.engine.agent(input.name);
      if(!created||!matches(created)){
        if(response?.status===400)fail(400,'The engine rejected this agent configuration');
        if(created)fail(409,'That agent name already exists. Its settings were kept.');
        throw Error('Agent creation unconfirmed');
      }
      store.db.prepare('INSERT INTO product_audit(type,actor_id,payload_json,created_at) VALUES(?,?,?,?)').run('audit.agent.management.created',ctx.owner.id,JSON.stringify({managerId:ctx.settings.agentId,agentId:created.id,triggerEventId:ctx.claims.triggerEventId}),Date.now());
      return c.json({agent:publicAgent(created),recovered:!response?.ok},response?.ok?201:200);
    } finally {creating.delete(input.name);}
  });
  routes.all('*',c=>c.json({error:'Not found'},404));
  app.route('/api/agent-management',routes);
}
