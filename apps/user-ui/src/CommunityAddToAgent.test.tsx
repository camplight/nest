import {expect,it,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {AddToAgent,createSkillAdder,ownedNativeAgents} from './CommunityAddToAgent';
import type {Agent} from './types';

const agents=[
 {name:'Writer',visibility:'PRIVATE',ownerHumanId:'me',mode:'CLASSIC'},
 {name:'Assistant',visibility:'PRIVATE',ownerHumanId:'me'},
 {name:'Wrapped',visibility:'PRIVATE',ownerHumanId:'me',mode:'WRAPPED'},
 {name:'Theirs',visibility:'PRIVATE',ownerHumanId:'someone-else'},
 {name:'Team',visibility:'PUBLIC',ownerHumanId:'me'},
] as Agent[];

it('offers only the private native agents the viewer owns',()=>{
 expect(ownedNativeAgents(agents,'me').map(agent=>agent.name)).toEqual(['Assistant','Writer']);
 expect(ownedNativeAgents(agents,null)).toEqual([]);
});

it('adds the latest version to a chosen agent, and says so when an older version is open',()=>{
 const html=renderToStaticMarkup(<AddToAgent skill="weekly-pulse" latestVersion="1.2.0" viewedVersion="1.0.0" agents={ownedNativeAgents(agents,'me')} onHostInstall={()=>undefined}/>);
 expect(html).toContain('aria-label="Add to an agent"');
 expect(html).toMatch(/<option value="Assistant"[^>]*>Assistant<\/option><option value="Writer"[^>]*>Writer<\/option>/);
 expect(html).toContain('Installs v1.2.0 into the agent’s workspace and turns it on.');
 expect(html).toContain('You are viewing v1.0.0; agents always get the latest version.');
 expect(html).toMatch(/<button type="button"[^>]*>Add and turn on<\/button>/);
 expect(html).toContain('Install on another host instead');
});

it('points people without a private agent to the host install',()=>{
 const html=renderToStaticMarkup(<AddToAgent skill="weekly-pulse" latestVersion="1.0.0" viewedVersion="1.0.0" agents={[]} onHostInstall={()=>undefined}/>);
 expect(html).toContain('You don’t own a private Nest agent to add this skill to.');
 expect(html).not.toContain('<select');
 expect(html).not.toContain('You are viewing');
});

it('turns the skill on through the Skills card route and explains refusals',async()=>{
 const fetcher=vi.fn(async()=>({}));
 expect(await createSkillAdder(fetcher)('My Agent','weekly-pulse')).toEqual({status:'added'});
 const [path,init]=fetcher.mock.calls[0] as unknown as [string,RequestInit];
 expect(path).toBe('/api/agents/My%20Agent/skills/weekly-pulse');
 expect(init.method).toBe('PUT');
 expect(JSON.parse(String(init.body))).toEqual({enabled:true});
 const refuse=(message:string)=>vi.fn(async()=>{throw new Error(message);});
 expect(await createSkillAdder(refuse('{"error":"Could not install weekly-pulse: Skill already installed"}'))('A','weekly-pulse')).toEqual({status:'failed',message:'Could not install weekly-pulse: Skill already installed'});
 expect(await createSkillAdder(refuse('network down'))('A','weekly-pulse')).toEqual({status:'failed',message:'Could not add the skill. Please retry.'});
});
