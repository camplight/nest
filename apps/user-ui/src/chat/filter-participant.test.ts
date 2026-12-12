import {describe,expect,it} from 'vitest';
import type {EventRow} from '../types';
import {buildTimeline} from './timeline';
import {filterTimelineByApp} from './filter-app';
import {filterTimelineByParticipant,participantFilterStays,keepsParticipantAfterOwnMessage,participantHasLines,showsParticipantFilter,toFilterParticipants,type Participant} from './filter-participant';

const msg=(id:string,source:string,text:string,createdAt:number,payload:Record<string,unknown>={}):EventRow=>({id,type:'message.created',source,channelId:'c1',payload:{text,...payload},createdAt});
const tool=(id:string,source:string,createdAt:number):EventRow=>({id,type:'tool.started',source,channelId:'c1',payload:{tool:'shell_run',args:{command:'ls'}},createdAt});
const events=[
  msg('m1','human:ada','Hello',1000),
  msg('m2','human:bo','Hi',2000),
  tool('t1','agent:Pip',3000),tool('t2','agent:Rex',3100),
  msg('m3','agent:Pip','Done',4000),
  msg('m4','agent:Switchyard','Handed off\nrest',5000,{nestSwitchyard:{kind:'handoff'}}),
];
const items=buildTimeline(events,{currentUsername:'ada',serviceAgent:'Switchyard'});
const ids=(list:ReturnType<typeof buildTimeline>)=>list.flatMap(item=>item.kind==='message'?[item.id]:item.events.map(event=>event.id));
const ada:Participant={type:'HUMAN',name:'ada'};
const pip:Participant={type:'AGENT',name:'Pip'};

describe('filterTimelineByParticipant',()=>{
  it('returns the same array for nobody',()=>{
    expect(filterTimelineByParticipant(items,null)).toBe(items);
  });
  it('keeps only a person\'s messages',()=>{
    expect(ids(filterTimelineByParticipant(items,ada))).toEqual(['m1']);
  });
  it('keeps an agent\'s messages and its own activity, not other agents\' activity or Switchyard lines',()=>{
    const out=filterTimelineByParticipant(items,pip);
    expect(ids(out).sort()).toEqual(['m3','t1']);
    expect(out.some(item=>item.kind==='message'&&item.switchyard!==undefined)).toBe(false);
  });
});

describe('participantFilterStays',()=>{
  it('is true for nobody and for someone in the chat with loaded lines',()=>{
    expect(participantFilterStays(null,[],[])).toBe(true);
    expect(participantFilterStays(pip,[ada,pip],items)).toBe(true);
  });
  it('is false once the participant left',()=>{
    expect(participantFilterStays(pip,[ada],items)).toBe(false);
    expect(participantFilterStays({type:'AGENT',name:'ada'},[ada],items)).toBe(false);
  });
  it('is false when the participant has no loaded lines',()=>{
    const rex:Participant={type:'AGENT',name:'Quiet'};
    expect(participantHasLines(items,rex)).toBe(false);
    expect(participantFilterStays(rex,[ada,pip,rex],items)).toBe(false);
    expect(participantFilterStays(pip,[ada,pip],[])).toBe(false);
  });
});

describe('toFilterParticipants',()=>{
  it('keeps people and agents case-insensitively, drops other types and the service agent',()=>{
    expect(toFilterParticipants([
      {subscriberType:'human',subscriberId:'ada'},{subscriberType:'AGENT',subscriberId:'Pip'},
      {subscriberType:'TEAM',subscriberId:'ops'},{subscriberType:'agent',subscriberId:'Switchyard'},
    ],'Switchyard')).toEqual([{type:'HUMAN',name:'ada'},{type:'AGENT',name:'Pip'}]);
  });
});

describe('showsParticipantFilter',()=>{
  it('needs more than two participants',()=>{
    expect(showsParticipantFilter([ada,pip])).toBe(false);
    expect(showsParticipantFilter([ada,pip,{type:'HUMAN',name:'bo'}])).toBe(true);
  });
});

describe('keepsParticipantAfterOwnMessage',()=>{
  it('drops a chosen participant when I send, unless it is me',()=>{
    expect(keepsParticipantAfterOwnMessage(pip,'ada')).toBe(false);
    expect(keepsParticipantAfterOwnMessage({type:'HUMAN',name:'bo'},'ada')).toBe(false);
    expect(keepsParticipantAfterOwnMessage(ada,'ada')).toBe(true);
    expect(keepsParticipantAfterOwnMessage(null,'ada')).toBe(true);
  });
  it('treats an agent named like me as someone else',()=>{
    expect(keepsParticipantAfterOwnMessage({type:'AGENT',name:'ada'},'ada')).toBe(false);
  });
});
describe('participant filter under an app filter',()=>{
  const gh='gh pr view 12 --repo acme/web';
  const withApp=buildTimeline([...events,{id:'g1',type:'tool.started',source:'agent:Pip',channelId:'c1',payload:{tool:'shell_run',args:{command:gh}},createdAt:3500}],{currentUsername:'ada',serviceAgent:'Switchyard'});
  const appOnly=filterTimelineByApp(withApp,'github');
  it('keeps no person lines once the app filter dropped messages',()=>{
    expect(appOnly.length).toBeGreaterThan(0);
    expect(participantHasLines(withApp,ada)).toBe(true);
    expect(participantHasLines(appOnly,ada)).toBe(false);
    expect(participantFilterStays(ada,[ada,pip,{type:'AGENT',name:'Rex'}],appOnly)).toBe(false);
  });
  it('still shows the agent whose app call it is',()=>{
    expect(participantHasLines(appOnly,pip)).toBe(true);
  });
});
