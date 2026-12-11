import {describe,it,expect} from 'vitest';
import {findMention,insertMention,joiningOnSend,mentionCandidates,mentionsAPerson,rankMentions,type MentionCandidate} from './mentions';
describe('inline mention completion',()=>{
 it('opens only for a mention at the caret, outside emails, URLs, code and selections',()=>{
  expect(findMention('Hello @pff',10)).toEqual({start:6,end:10,query:'pff'});
  for(const text of ['name@example.com','https://example/@name','`@name','```\n@name','hello @name finished'])expect(findMention(text,text.length)).toBeNull();
  expect(findMention('@puff',2,5)).toBeNull();
  expect(findMention('(@ки',4)?.query).toBe('ки');
 });
 it('fuzzy matches case-insensitively and ranks exact/prefix matches before subsequences',()=>{
  const candidates=mentionCandidates([{name:'PuffAlice'},{name:'Puff'},{name:'Moss'}],[{username:'alice@example.com'}],[]);
  expect(rankMentions(candidates,'PUFF').map(c=>c.name)).toEqual(['Puff','PuffAlice']);
  expect(rankMentions(candidates,'pffalc').map(c=>c.name)).toEqual(['PuffAlice']);
  expect(rankMentions(candidates,'alice').map(c=>c.name)).toEqual(['alice@example.com','PuffAlice']);
  expect(rankMentions(candidates,'missing')).toEqual([]);
 });
 it('deduplicates visible candidates, keeps human/agent identities separate and prioritizes members',()=>{
  const candidates=mentionCandidates([{name:'same'},{name:'same'},{name:'outsider'}],[{username:'same'}],[{subscriberType:'AGENT',subscriberId:'same'}]);
  expect(candidates).toHaveLength(3);
  expect(rankMentions(candidates,'')[0]).toMatchObject({kind:'Agent',name:'same',inConversation:true});
 });
 it('never offers the Switchyard service agent, from the roster or the chat\'s members',()=>{
  const candidates=mentionCandidates([{name:'Pip'},{name:'Switchyard'}],[],[{subscriberType:'AGENT',subscriberId:'Switchyard'}],'Switchyard');
  expect(candidates.map(c=>c.name)).toEqual(['Pip']);
  expect(mentionCandidates([{name:'Switchyard'}],[],[]).map(c=>c.name)).toEqual(['Switchyard']);
 });
 it('inserts at the caret without losing following text, punctuation, names with spaces or email handles',()=>{
  expect(insertMention('Hi @pu, thanks',findMention('Hi @pu, thanks',6)!,'Puff')).toEqual({value:'Hi @Puff, thanks',caret:8});
  expect(insertMention('Hi @puff later',findMention('Hi @puff later',6)!,'PuffAlice').value).toBe('Hi @PuffAlice later');
  expect(insertMention('@rd',findMention('@rd',3)!,'Research & Design').value).toBe('@Research & Design ');
  expect(insertMention('@al',findMention('@al',3)!,'alice@example.com').value).toBe('@alice@example.com ');
 });
});

import {reconcileMentions} from './mentions';
it('keeps structured mentions across surrounding edits and drops edited or deleted names',()=>{
 const original='Ask @Research & Design, please';const mention={kind:'AGENT' as const,name:'Research & Design',start:4,end:22};
 expect(reconcileMentions(original,'Today: '+original,[mention])).toEqual([{...mention,start:11,end:29}]);
 expect(reconcileMentions(original,original+' now',[mention])).toEqual([mention]);
 expect(reconcileMentions(original,'Ask @Research & Develop, please',[mention])).toEqual([]);
 expect(reconcileMentions(original,'Ask , please',[mention])).toEqual([]);
});

describe('joiningOnSend',()=>{
 const candidate=(name:string,kind:'Agent'|'Person',inConversation:boolean,extra={}):MentionCandidate=>({id:kind+name,name,kind,inConversation,...extra});
 const mention=(name:string,kind:'AGENT'|'HUMAN',start=0)=>({kind,name,start,end:start+name.length+1});
 it('lists each picked agent or person not yet in the chat once',()=>{
  const candidates=[candidate('Marlo','Agent',false),candidate('Pip','Agent',true),candidate('sara','Person',false)];
  expect(joiningOnSend([mention('Marlo','AGENT'),mention('Pip','AGENT',8),mention('Marlo','AGENT',13),mention('sara','HUMAN',20)],candidates).map(c=>c.name)).toEqual(['Marlo','sara']);
 });
 it('matches the kind, so an agent and a person with one name stay apart',()=>{
  expect(joiningOnSend([mention('Sam','HUMAN')],[candidate('Sam','Agent',false),candidate('Sam','Person',true)])).toEqual([]);
 });
 it('skips blocked candidates and names it no longer knows',()=>{
  expect(joiningOnSend([mention('Gone','AGENT'),mention('Locked','AGENT',6)],[candidate('Locked','Agent',false,{inviteBlockedReason:'Owner only'})])).toEqual([]);
 });
});
describe('mention inbox refreshes',()=>{
 it('only for messages that mention a person',()=>{
  expect(mentionsAPerson({payload:{text:'hi',mentions:[{kind:'HUMAN',name:'alice',start:0,end:6}]}})).toBe(true);
  for(const payload of [{text:'hi',mentions:[]},{text:'hi',mentions:[{kind:'AGENT',name:'Puff'}]},{text:'hi'},undefined,{mentions:'HUMAN'},{mentions:[null]}])
   expect(mentionsAPerson({payload})).toBe(false);
  expect(mentionsAPerson(undefined)).toBe(false);
 });
});
