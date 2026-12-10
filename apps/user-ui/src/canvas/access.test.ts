import {describe,expect,it} from 'vitest';
import {mentionedPeople,promptFor} from './access';

describe('promptFor',()=>{
  it('asks nothing of a viewer, lets an editor ask the owner and the owner share',()=>{
    expect(promptFor('view',['a'],new Set())).toEqual([]);
    expect(promptFor('edit',['a'],new Set())).toEqual([{humanId:'a',mode:'ask'}]);
    expect(promptFor('owner',['a'],new Set())).toEqual([{humanId:'a',mode:'share'}]);
  });
  it('skips people already prompted for on this canvas',()=>{
    expect(promptFor('owner',['a','b','a'],new Set(['b']))).toEqual([{humanId:'a',mode:'share'}]);
  });
});

describe('mentionedPeople',()=>{
  it('maps mentioned people to ids, leaving out agents, unknown names and the sender',()=>{
    const humans=[{id:'h1',username:'me'},{id:'h2',username:'blagoi'},{username:'noid'}];
    const mentions=[{kind:'HUMAN' as const,name:'blagoi',start:0,end:7},{kind:'AGENT' as const,name:'Pip',start:8,end:12},
      {kind:'HUMAN' as const,name:'me',start:13,end:16},{kind:'HUMAN' as const,name:'ghost',start:17,end:23},{kind:'HUMAN' as const,name:'blagoi',start:24,end:31}];
    expect(mentionedPeople(mentions,humans,'h1')).toEqual(['h2']);
  });
});
