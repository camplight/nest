import {describe,expect,it} from 'vitest';
import type {BoardCard,CanvasBoard} from '@nest/schemas';
import type {Channel} from '../types';
import {forkParentTitle,withPersonalChatTitles} from './personal-title';

const card=(channelId:string,title:string)=>({canvasId:'c1',channelId,x:0,y:0,w:280,version:1,placedBy:'h1',placedAt:1,access:'open',title,participants:[]}) as unknown as BoardCard;
const board=(cards:BoardCard[])=>({canvas:{id:'c1'},cards,areas:[],links:[]}) as unknown as CanvasBoard;
const personal:Channel={id:'p1',name:'nest-personal-3f2a',metadata:{nestPersonalAgent:'setup-1'},participants:[{subscriberType:'HUMAN',subscriberId:'robin@example.com'},{subscriberType:'AGENT',subscriberId:'Robin-Agent'}]} as Channel;

describe('withPersonalChatTitles',()=>{
  it('titles the personal chat card by its agent and leaves other cards alone',()=>{
    const result=withPersonalChatTitles(board([card('p1','nest-personal-3f2a'),card('x','Plans')]),[personal,{id:'x',name:'Plans'} as Channel]);
    expect(result.cards.map(c=>c.access==='open'?c.title:null)).toEqual(['Robin-Agent','Plans']);
  });
  it("titles it by the member's own agent when another agent joined",()=>{
    const joined={...personal,participants:[{subscriberType:'AGENT',subscriberId:'Alpha-Helper'},...personal.participants!]} as Channel;
    const result=withPersonalChatTitles(board([card('p1','nest-personal-3f2a')]),[joined],'Robin-Agent');
    expect(result.cards.map(c=>c.access==='open'?c.title:null)).toEqual(['Robin-Agent']);
  });
  it('returns the same board when nothing is personal or no agent is known',()=>{
    const b=board([card('p1','nest-personal-3f2a')]);
    expect(withPersonalChatTitles(b,[{...personal,participants:[]} as Channel])).toBe(b);
    expect(withPersonalChatTitles(b,[])).toBe(b);
  });
});

describe('forkParentTitle',()=>{
  it('names a forked personal agent chat by its agent, not the board snapshot\'s engine name',()=>{
    const input={board:board([card('p1','nest-personal-3f2a')]),channels:[personal],candidates:[],projects:[],personalAgent:'Robin-Agent'};
    expect(forkParentTitle('p1',input)).toBe('Robin-Agent');
    expect(forkParentTitle('p1',{...input,board:null})).toBe('Robin-Agent');
  });
  it('keeps other chats\' card titles and falls back to this chat',()=>{
    const input={board:board([card('x','Plans')]),channels:[{id:'x',name:'plans-raw'} as Channel],candidates:[],projects:[],personalAgent:null};
    expect(forkParentTitle('x',input)).toBe('Plans');
    expect(forkParentTitle('gone',input)).toBe('this chat');
  });
});
