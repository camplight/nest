import {describe,expect,it} from 'vitest';
import {freshReplies,repliesDuringTurn,workingTurnsAfter} from './working-placement';

const turn={agent:'Pip',triggerEventId:'q1',since:1};
const context={redirects:new Map<string,string>(),loaded:new Set(['q1','q2','a1'])};

describe('working row placement',()=>{
 it('follows the triggering message until the turn replies',()=>{
  expect(workingTurnsAfter([turn],'q1',false,context)).toEqual([turn]);
  expect(workingTurnsAfter([turn],'a1',true,context)).toEqual([]);
 });

 it('stays at the end between two answers of the same turn',()=>{
  const answered=repliesDuringTurn([turn],[
   {id:'q2',type:'message.created',source:'human:ann',createdAt:2},
   {id:'a1',type:'message.created',source:'agent:Pip',createdAt:3},
  ]);
  expect([...answered]).toEqual([['Pip','a1']]);
  expect(workingTurnsAfter([turn],'q1',false,{...context,answered})).toEqual([]);
  expect(workingTurnsAfter([turn],'a1',true,{...context,answered})).toEqual([turn]);
  // A reply from before the turn began does not count.
  expect(repliesDuringTurn([{...turn,since:5}],[{id:'a0',type:'message.created',source:'agent:Pip',createdAt:3}]).size).toBe(0);
 });

 it('hides the row of an agent whose draft message stands in for it',()=>{
  const hidden=new Set(['Pip']);
  expect(workingTurnsAfter([turn],'q1',false,{...context,hidden})).toEqual([]);
  expect(workingTurnsAfter([turn],'a1',true,{...context,hidden})).toEqual([]);
  // A stopping or interrupted turn still shows its state.
  const stopping={...turn,stopping:true as const};
  expect(workingTurnsAfter([stopping],'q1',false,{...context,hidden})).toEqual([stopping]);
 });

 it('uses the last item when the trigger is not loaded',()=>{
  const away={...turn,triggerEventId:'gone'};
  expect(workingTurnsAfter([away],'a1',true,context)).toEqual([away]);
  expect(workingTurnsAfter([away],'q1',false,context)).toEqual([]);
 });
});

describe('freshReplies',()=>{
 it('treats the replies a chat opens with as already seen, so its working rows stay visible',()=>{
  // Still loading: nothing is known yet, so nothing is seen or fresh.
  let step=freshReplies(null,new Map(),false);
  expect(step).toEqual({seen:null,fresh:[]});
  // Loaded mid-turn: Pom's earlier reply is history, not a reply that just arrived.
  step=freshReplies(step.seen,new Map([['Pom','m1']]),true);
  expect(step.fresh).toEqual([]);
  // A reply that arrives afterwards is fresh.
  step=freshReplies(step.seen,new Map([['Pom','m2'],['Kit','m3']]),true);
  expect(step.fresh).toEqual(['Pom','Kit']);
  step=freshReplies(step.seen,new Map([['Pom','m2'],['Kit','m3']]),true);
  expect(step.fresh).toEqual([]);
 });
});
