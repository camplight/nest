import {describe,expect,it} from 'vitest';
import {messagePlainText} from './json-render';
import {secretInputPlainText,splitSecretInputs} from './secret-input';
import {buildTimeline} from './timeline';

// Synthetic fixtures: the shape OrgOps' secrets skill asks agents to return, and Nest's older tag.
const ORGOPS='<orgops-secret-input key="SYNTHETIC_API_KEY" label="Set the synthetic key" submit-label="Store it" description="Stored only for this agent."></orgops-secret-input>';
const NEST='<nest-secret-input key="OTHER_KEY" label="Other key"/>';

describe('splitSecretInputs',()=>{
 it('leaves tags inside Markdown code as text so examples never become forms',()=>{
  for(const text of [
   'Use this:\n```html\n'+ORGOPS+'\n```',
   'Use this:\n~~~\n'+NEST+'\n~~~\nDone.',
   'Unfinished example:\n```\n'+ORGOPS,
   'Inline: `'+NEST+'` is the tag.',
   'Double: ``'+NEST+'`` here.',
  ])expect(splitSecretInputs(text,'agent')).toEqual([{kind:'text',text}]);
 });
 it('still reads a real tag after a closed code block or inline code',()=>{
  const text='Example `code` and:\n```\nnot a form\n```\n'+ORGOPS;
  expect(splitSecretInputs(text,'agent').map(part=>part.kind)).toEqual(['text','secret-input']);
 });
 it('reads an OrgOps tag that is the whole agent message',()=>{
  expect(splitSecretInputs(ORGOPS,'agent')).toEqual([{kind:'secret-input',spec:{
   key:'SYNTHETIC_API_KEY',label:'Set the synthetic key',submitLabel:'Store it',description:'Stored only for this agent.'}}]);
 });
 it('reads the Nest tag, self-closing, with defaults for missing attributes',()=>{
  expect(splitSecretInputs('<nest-secret-input key="OTHER_KEY"></nest-secret-input>','agent')).toEqual([{kind:'secret-input',spec:{
   key:'OTHER_KEY',label:'Set OTHER_KEY',submitLabel:'Save secret',description:''}}]);
  expect(splitSecretInputs(NEST,'agent')).toEqual([{kind:'secret-input',spec:{key:'OTHER_KEY',label:'Other key',submitLabel:'Save secret',description:''}}]);
 });
 it('keeps text around forms and reads several forms',()=>{
  expect(splitSecretInputs(`Before\n${ORGOPS}\nbetween\n${NEST}`,'agent').map(part=>part.kind==='text'?part.text:part.spec.key))
   .toEqual(['Before\n','SYNTHETIC_API_KEY','\nbetween\n','OTHER_KEY']);
 });
 it('accepts single quotes, any attribute case and HTML entities',()=>{
  const [part]=splitSecretInputs(`<ORGOPS-SECRET-INPUT KEY='K1' Label='Tom &amp; Jerry &quot;key&quot;'></ORGOPS-SECRET-INPUT>`,'agent');
  expect(part).toEqual({kind:'secret-input',spec:{key:'K1',label:'Tom & Jerry "key"',submitLabel:'Save secret',description:''}});
 });
 it('ignores package: the form always stores a private secret for the agent',()=>{
  const [part]=splitSecretInputs('<orgops-secret-input package="legacy-pkg" key="K2" scope-type="public"></orgops-secret-input>','agent');
  expect(part).toEqual({kind:'secret-input',spec:{key:'K2',label:'Set K2',submitLabel:'Save secret',description:''}});
  expect(Object.keys(part.kind==='secret-input'?part.spec:{})).not.toContain('package');
 });
 it('never renders a form in a human or system message',()=>{
  expect(splitSecretInputs(ORGOPS,'human')).toEqual([{kind:'text',text:ORGOPS}]);
  expect(splitSecretInputs(ORGOPS,'system')).toEqual([{kind:'text',text:ORGOPS}]);
 });
 it('asks for the name when the agent names no key, as in a generic "add a secret" request',()=>{
  // The exact tag an agent sent for "I want to add new secret".
  const text='<orgops-secret-input label="Add a new secret" submit-label="Save secret" description="Enter the secret name (key) and value."></orgops-secret-input>';
  expect(splitSecretInputs(text,'agent')).toEqual([{kind:'secret-input',spec:{key:'',label:'Add a new secret',submitLabel:'Save secret',description:'Enter the secret name (key) and value.'}}]);
  expect(splitSecretInputs('<nest-secret-input/>','agent')).toEqual([{kind:'secret-input',spec:{key:'',label:'Add a secret',submitLabel:'Save secret',description:''}}]);
  expect(secretInputPlainText('Here: '+text,'agent')).toBe('Here: [secret input]');
 });
 it('leaves a tag with an invalid key or broken markup as text',()=>{
  for(const text of ['<orgops-secret-input key="bad key!"></orgops-secret-input>',
   '<orgops-secret-input key="K">unclosed','<orgops-secret-input key="K"></nest-secret-input>'])
   expect(splitSecretInputs(text,'agent')).toEqual([{kind:'text',text}]);
 });
});

describe('placeholders for text that leaves the page',()=>{
 it('replaces each agent form with its key placeholder',()=>{
  expect(secretInputPlainText(`Please add it:\n${ORGOPS}`,'agent')).toBe('Please add it:\n[secret input: SYNTHETIC_API_KEY]');
  expect(secretInputPlainText(NEST,'agent')).toBe('[secret input: OTHER_KEY]');
 });
 it('keeps human text unchanged',()=>{
  expect(secretInputPlainText(ORGOPS,'human')).toBe(ORGOPS);
 });
 it('reads a timeline message by its author',()=>{
  const [agent,human]=buildTimeline([
   {id:'a1',type:'message.created',source:'agent:Pip',payload:{text:ORGOPS},createdAt:1},
   {id:'h1',type:'message.created',source:'human:synthetic-owner',payload:{text:'plain'},createdAt:2},
  ],{currentUsername:'synthetic-owner'});
  expect(agent?.kind==='message'&&messagePlainText(agent)).toBe('[secret input: SYNTHETIC_API_KEY]');
  expect(human?.kind==='message'&&messagePlainText(human)).toBe('plain');
 });
});
