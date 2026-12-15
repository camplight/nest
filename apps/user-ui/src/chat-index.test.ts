import {describe,expect,it} from 'vitest';
import type {ChatPreference,Project} from '@nest/schemas';
import {buildChatIndex,keepKnownPreferences,keepKnownServiceAgent,chatCounts,chatHref,chatsWithAgent,yourChatsWithAgent,filterChats,recentChats,sortChats,starredChats} from './chat-index';
import type {Channel} from './types';

const human=(id:string)=>({subscriberType:'HUMAN',subscriberId:id});
const agent=(id:string)=>({subscriberType:'AGENT',subscriberId:id});
// Channels as GET /api/channels returns them: the engine row's snake_case created_at, and camelCase archivedAt.
const ch=(id:string,o:Partial<Channel>&{agent?:string}={}):Channel=>{
  const {agent:a,createdAt,...rest}=o;
  return {id,name:id,visibility:'PRIVATE',participants:[human('alice'),...(a?[agent(a)]:[])],...(createdAt!==undefined?{created_at:createdAt}:{}),...rest} as Channel;
};
const proj=(id:string,channelId:string,o:Partial<Project>={}):Project=>({id,ownerId:'alice',channelId,name:`P ${id}`,description:`about ${id}`,createdAt:1,...o});
const pref=(channelId:string,o:Partial<ChatPreference>={}):ChatPreference=>({channelId,starred:false,starredAt:null,lastVisitedAt:0,lastOwnMessageAt:0,...o});
const base={projects:[] as Project[],channels:[] as Channel[],preferences:[] as ChatPreference[],latestMessageAt:new Map<string,number>(),unread:{} as Record<string,number>,userId:'alice-id',username:'alice',viewerTeamIds:[] as string[],serviceAgent:null as string|null};

describe('chat index',()=>{
  it('lists a project chat once even when it has a conversation agent',()=>{
    const p=proj('p1','c1');
    const items=buildChatIndex({...base,projects:[p],channels:[ch('c1',{agent:'Moss'})]});
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({kind:'project',projectId:'p1',agent:null,name:'P p1',description:'about p1',channelId:'c1'});
  });
  it('builds agent and group chats',()=>{
    const items=buildChatIndex({...base,channels:[ch('a',{agent:'Moss'}),ch('g',{name:'ops'}),ch('dm',{kind:'HUMAN_AGENT_DM',agent:'Moss'})]});
    const by=Object.fromEntries(items.map(i=>[i.channelId,i]));
    expect(by.a).toMatchObject({kind:'agent',agent:'Moss'});
    expect(by.g).toMatchObject({kind:'group',agent:null});
    expect(by.dm).toMatchObject({kind:'agent',name:'First conversation'});
  });
  it("names the personal agent chat by the member's own agent when another agent joined",()=>{
    const personal=ch('p',{name:'nest-personal-3f2a',metadata:{nestPersonalAgent:'setup-1'},participants:[agent('Alpha-Helper'),agent('Moss'),human('alice')]});
    expect(buildChatIndex({...base,channels:[personal],personalAgent:'Moss'})[0]).toMatchObject({name:'Moss'});
    expect(buildChatIndex({...base,channels:[personal]})[0]).toMatchObject({name:'Alpha-Helper'});
  });
  it('group chat names drop the # prefix',()=>{
    const items=buildChatIndex({...base,channels:[ch('g',{name:'ops'})]});
    expect(items[0]).toMatchObject({kind:'group',name:'ops'});
    expect(filterChats(items,'all','# ops')).toHaveLength(0);
    expect(filterChats(items,'all','ops')).toHaveLength(1);
    // A plain chat with one agent shows the agent's face, so it drops the prefix too.
    expect(buildChatIndex({...base,channels:[ch('a',{name:'Chat with Moss 1',agent:'Moss'})]})[0]).toMatchObject({kind:'agent',name:'Chat with Moss 1'});
  });
  it('lists a service-agent-only chat as a group with no face',()=>{
    const items=buildChatIndex({...base,serviceAgent:'Switchyard',channels:[ch('s',{agent:'Switchyard',visibility:'PRIVATE'})]});
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({kind:'group',agent:null});
  });
  it('drops preferences for channels that are gone',()=>{
    const items=buildChatIndex({...base,channels:[ch('c1')],preferences:[pref('gone',{starred:true,starredAt:1}),pref('c1')]});
    expect(items.map(i=>i.channelId)).toEqual(['c1']);
  });
  it('activity is the max of visit, own message, seen message and project activity',()=>{
    const p=proj('p1','c1',{lastActivityAt:50});
    const at=(o:Partial<Parameters<typeof buildChatIndex>[0]>,c=ch('c1'))=>buildChatIndex({...base,channels:[c],...o})[0].activityAt;
    expect(at({preferences:[pref('c1',{lastVisitedAt:10})]})).toBe(10);
    expect(at({preferences:[pref('c1',{lastOwnMessageAt:20})]})).toBe(20);
    expect(at({latestMessageAt:new Map([['c1',30]])})).toBe(30);
    expect(at({projects:[p]})).toBe(50);
    expect(at({},ch('c1',{createdAt:70}))).toBe(70);
    expect(at({projects:[p],preferences:[pref('c1',{lastVisitedAt:10,lastOwnMessageAt:20})],latestMessageAt:new Map([['c1',30]])})).toBe(50);
  });
  it('recent excludes starred, archived and unvisited unjoined chats and caps the list',()=>{
    const channels=[ch('a'),ch('b'),ch('c'),ch('star'),ch('arch',{archivedAt:5}),ch('pub',{visibility:'PUBLIC',participants:[human('bob')]})];
    const items=buildChatIndex({...base,channels,preferences:[pref('a',{lastVisitedAt:1}),pref('b',{lastVisitedAt:3}),pref('c',{lastVisitedAt:2}),pref('star',{starred:true,starredAt:1,lastVisitedAt:9})]});
    expect(recentChats(items,10).map(i=>i.channelId)).toEqual(['b','c','a']);
    expect(recentChats(items,2).map(i=>i.channelId)).toEqual(['b','c']);
  });
  it('recent shows a public or shared chat once the person has visited it',()=>{
    const channels=[ch('a'),ch('pub',{visibility:'PUBLIC',participants:[human('bob')]}),ch('shared',{participants:[human('bob')],shares:[{viewerType:'HUMAN',viewerId:'alice'}]})];
    const unvisited=buildChatIndex({...base,channels,preferences:[pref('a',{lastVisitedAt:1})],latestMessageAt:new Map([['pub',50],['shared',60]])});
    expect(unvisited.find(i=>i.channelId==='pub')).toMatchObject({joined:false,visited:false});
    expect(recentChats(unvisited,10).map(i=>i.channelId)).toEqual(['a']);
    const visited=buildChatIndex({...base,channels,preferences:[pref('a',{lastVisitedAt:1}),pref('pub',{lastVisitedAt:99}),pref('shared',{lastVisitedAt:98})]});
    expect(visited.find(i=>i.channelId==='pub')).toMatchObject({joined:false,visited:true,tag:'Public'});
    expect(recentChats(visited,10).map(i=>i.channelId)).toEqual(['pub','shared','a']);
  });
  it('reads the engine channel shape (snake_case created_at, archivedAt)',()=>{
    // GET /api/channels spreads the engine row (created_at, archived_at, owner_human_id, …) and adds camelCase archivedAt.
    const engine={id:'new',name:'Chat with Moss 2',description:null,owner_human_id:'alice-id',visibility:'PRIVATE',kind:'GROUP',metadata_json:null,
      direct_participant_key:null,created_at:1765500000000,archived_at:null,ownerHumanId:'alice-id',metadata:{},participants:[human('alice'),agent('Moss')],
      archivedAt:null,shares:[],canPost:true,canManage:true} as unknown as Channel;
    const archived={...engine,id:'old',created_at:5,archived_at:1765400000000,archivedAt:1765400000000} as unknown as Channel;
    const others=Array.from({length:6},(_,n)=>ch(`o${n}`));
    const items=buildChatIndex({...base,channels:[...others,engine,archived],preferences:others.map((o,n)=>pref(o.id,{lastVisitedAt:1765400000000+n}))});
    expect(items.find(i=>i.channelId==='new')).toMatchObject({activityAt:1765500000000,archived:false,archivedAt:null});
    expect(items.find(i=>i.channelId==='old')).toMatchObject({archived:true,archivedAt:1765400000000});
    // A chat made a moment ago leads Recent even with six other chats visited before it.
    expect(recentChats(items,6)[0]?.channelId).toBe('new');
  });
  it('carries whether the person may manage the chat (rename, archive)',()=>{
    const items=buildChatIndex({...base,projects:[proj('mine','pm',{ownerId:'alice-id'}),proj('theirs','pt',{ownerId:'bob-id'})],channels:[
      ch('own',{canManage:true}),ch('pub',{visibility:'PUBLIC',participants:[human('bob')],canManage:false}),ch('legacy'),
      ch('pm',{canManage:true}),ch('pt',{canManage:true}),
    ]});
    const by=Object.fromEntries(items.map(i=>[i.channelId,i.canManage]));
    // The engine's canManage decides for chats; a project is also its owner's alone (as the canvas and project settings treat it).
    expect(by).toEqual({own:true,pub:false,legacy:true,pm:true,pt:false});
  });
  it('starred keeps star order',()=>{
    const items=buildChatIndex({...base,channels:[ch('a'),ch('b'),ch('c',{archivedAt:1})],preferences:[pref('a',{starred:true,starredAt:20}),pref('b',{starred:true,starredAt:10}),pref('c',{starred:true,starredAt:5})]});
    expect(starredChats(items).map(i=>i.channelId)).toEqual(['b','a']);
  });
  it('tags public and shared chats',()=>{
    const items=buildChatIndex({...base,channels:[
      ch('pub',{visibility:'PUBLIC',participants:[human('bob')]}),
      ch('mine',{visibility:'PUBLIC'}),
      ch('shared',{participants:[human('bob')],shares:[{viewerType:'HUMAN',viewerId:'alice'}]}),
    ]});
    const by=Object.fromEntries(items.map(i=>[i.channelId,i]));
    expect(by.pub).toMatchObject({tag:'Public',joined:false});
    expect(by.mine).toMatchObject({tag:null,joined:true});
    expect(by.shared).toMatchObject({tag:'Shared with you',joined:false});
  });
  it('filter counts',()=>{
    const items=buildChatIndex({...base,projects:[proj('p1','c1')],channels:[ch('c1'),ch('a',{agent:'Moss'}),ch('g'),ch('old',{agent:'Moss',archivedAt:3}),ch('oldp',{})],});
    expect(chatCounts(items)).toEqual({all:4,projects:1,agents:1,archived:1});
    expect(filterChats(items,'archived','').map(i=>i.channelId)).toEqual(['old']);
    expect(filterChats(items,'agents','').map(i=>i.channelId)).toEqual(['a']);
  });
  it('filters by query across name, description, agent and participant names',()=>{
    const items=buildChatIndex({...base,names:new Map([['bob','Robert']]),projects:[proj('p1','c1',{name:'Launch',description:'quarterly plan'})],channels:[ch('c1'),ch('a',{agent:'Moss'}),ch('g',{participants:[human('alice'),human('bob')]})]});
    expect(filterChats(items,'all','LAUNCH').map(i=>i.channelId)).toEqual(['c1']);
    expect(filterChats(items,'all','quarterly').map(i=>i.channelId)).toEqual(['c1']);
    expect(filterChats(items,'all','mos').map(i=>i.channelId)).toEqual(['a']);
    expect(filterChats(items,'all','robert').map(i=>i.channelId)).toEqual(['g']);
  });
  it('sorts by activity or name',()=>{
    const items=buildChatIndex({...base,channels:[ch('b',{name:'beta'}),ch('a',{name:'alpha'})],preferences:[pref('b',{lastVisitedAt:9})]});
    expect(sortChats(items,'activity').map(i=>i.channelId)).toEqual(['b','a']);
    expect(sortChats(items,'name').map(i=>i.channelId)).toEqual(['a','b']);
  });
  it('chatsWithAgent includes projects where the agent is a member',()=>{
    const items=buildChatIndex({...base,projects:[proj('p1','c1')],channels:[ch('c1',{participants:[human('alice'),agent('Moss')]}),ch('a',{agent:'Moss'}),ch('o',{agent:'Other'})]});
    expect(chatsWithAgent(items,'Moss').map(i=>i.channelId).sort()).toEqual(['a','c1']);
  });
  it('yourChatsWithAgent keeps joined chats only',()=>{
    const items=buildChatIndex({...base,channels:[ch('a',{agent:'Moss'}),ch('pub',{visibility:'PUBLIC',participants:[human('bob'),agent('Moss')]} as Partial<Channel>)]});
    expect(chatsWithAgent(items,'Moss').map(i=>i.channelId).sort()).toEqual(['a','pub']);
    expect(yourChatsWithAgent(items,'Moss').map(i=>i.channelId)).toEqual(['a']);
  });
  it('carries unread from a map or a record',()=>{
    const a=buildChatIndex({...base,channels:[ch('c1')],unread:{c1:3}})[0];
    const b=buildChatIndex({...base,channels:[ch('c1')],unread:new Map([['c1',4]])})[0];
    expect([a.unread,b.unread]).toEqual([3,4]);
  });
  it('chatHref',()=>{
    const items=buildChatIndex({...base,projects:[proj('p1','c1')],channels:[ch('c1'),ch('g')]});
    expect(chatHref(items.find(i=>i.channelId==='c1')!)).toBe('?view=projects&project=p1');
    expect(chatHref(items.find(i=>i.channelId==='g')!)).toBe('?channel=g');
  });
  it('keeps the known stars and visits when their fetch fails',()=>{
    const known=[pref('c1',{starred:true,starredAt:1,lastVisitedAt:5})];
    expect(keepKnownPreferences(known,undefined)).toBe(known);
    const fetched=[pref('c2')];
    expect(keepKnownPreferences(known,fetched)).toBe(fetched);
    expect(keepKnownPreferences(known,[])).toEqual([]);
  });
  it('keeps the known service agent when its fetch fails',()=>{
    expect(keepKnownServiceAgent('Switchyard',undefined)).toBe('Switchyard');
    expect(keepKnownServiceAgent('Switchyard',{name:null})).toBeNull();
    expect(keepKnownServiceAgent(null,{name:'Switchyard'})).toBe('Switchyard');
  });
});
