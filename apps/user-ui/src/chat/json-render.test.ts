import {describe,expect,it} from 'vitest';
import {buildTimeline} from './timeline';
import {actionMessage,actionReplySummary,messageExcerpt,messageParts,parseActionReply,plainMessageText,chartPoints,checklistItems,elementProps,options,parseJsonRender,secretActionWrite,secretFields,secretInputWrite,splitJsonRender,type JsonRenderSpec} from './json-render';

// Synthetic fixtures in the shape OrgOps' json-render skill documents.
const SPEC={root:'page',elements:{
 page:{type:'Page',title:'My secrets',children:['private']},
 private:{type:'Section',props:{title:'Private · 2'},children:['list']},
 list:{type:'Checklist',items:['X_API_KEY — added Dec 3',{label:'OTHER_KEY'}]},
}};
const fence=(body:string,info='json-render')=>'```'+info+'\n'+body+'\n```';

describe('splitJsonRender',()=>{
 it('splits json-render fences out of the text and keeps other code blocks as text',()=>{
  const json=JSON.stringify(SPEC);
  const text=`Here they are:\n${fence(json)}\nAnd code:\n${fence('x=1','js')}`;
  expect(splitJsonRender(text)).toEqual([
   {kind:'text',text:'Here they are:\n'},
   {kind:'json-render',specText:json},
   {kind:'text',text:'\nAnd code:\n'+fence('x=1','js')},
  ]);
 });
 it('accepts tildes, an info string after json-render and a block still streaming',()=>{
  expect(splitJsonRender('~~~json-render v1\n{"a":1}\n~~~')).toEqual([{kind:'json-render',specText:'{"a":1}'}]);
  expect(splitJsonRender('Loading\n```json-render\n{"root":')).toEqual([{kind:'text',text:'Loading\n'},{kind:'json-render',specText:'{"root":'}]);
 });
 it('leaves text without a json-render fence alone',()=>{
  expect(splitJsonRender('plain ```json-render``` inline')).toEqual([{kind:'text',text:'plain ```json-render``` inline'}]);
 });
});

describe('parseJsonRender',()=>{
 it('reads root and elements, defaulting the root to the first element',()=>{
  expect(parseJsonRender(JSON.stringify(SPEC))).toEqual({spec:SPEC});
  expect(parseJsonRender(JSON.stringify({elements:{only:{type:'Section'}}}))).toEqual({spec:{root:'only',elements:{only:{type:'Section'}}}});
 });
 it('explains blocks it cannot show',()=>{
  expect(parseJsonRender('{"root":')).toEqual({error:'This block is not valid JSON.'});
  expect(parseJsonRender('[]')).toEqual({error:'A json-render block must be an object.'});
  expect(parseJsonRender('{"root":"missing","elements":{}}')).toEqual({error:'This block has no root element.'});
 });
});

describe('element helpers',()=>{
 it('merges flat and nested props, nested winning',()=>{
  expect(elementProps({type:'Section',title:'flat',props:{title:'nested',description:'d'}})).toEqual({title:'nested',description:'d'});
 });
 it('reads checklist items, options and chart points in every upstream shape',()=>{
  expect(checklistItems({items:['a',{title:'b'},{text:''},7]})).toEqual(['a','b']);
  expect(options({choices:['Yes',{label:'No',value:'no',hint:'Stop here'},{label:'No',value:'no'}]})).toEqual([
   {label:'Yes',value:'Yes',description:''},{label:'No',value:'no',description:'Stop here'}]);
  expect(chartPoints({data:[3,{label:'Tue',value:5},{x:'Wed',y:2},{name:'bad'},Number.NaN]})).toEqual([
   {label:'1',value:3},{label:'Tue',value:5},{label:'Wed',value:2}]);
 });
});

describe('secrets in blocks',()=>{
 const spec:JsonRenderSpec={root:'page',elements:{
  page:{type:'Page',children:['note','key','token','save','send']},
  note:{type:'Question',title:'Note'},
  key:{type:'SecretInput',key:'X_API_KEY'},
  token:{type:'Question',title:'Token'},
  save:{type:'ActionButton',title:'Save token',action:{name:'secret.set',params:{key:'TOKEN',valueField:'token'}}},
  send:{type:'ActionButton',title:'Continue',action:{name:'continue',params:{step:2}}},
 }};
 it('treats SecretInputs and the fields secret actions read as secret',()=>{
  expect([...secretFields(spec)].sort()).toEqual(['key','token']);
  const fieldless:JsonRenderSpec={root:'p',elements:{p:{type:'Page'},q:{type:'Question'},b:{type:'ActionButton',action:{name:'secret.set',params:{key:'K'}}}}};
  expect([...secretFields(fieldless)]).toEqual(['q']);
 });
 it('never puts a secret into an action message',()=>{
  const text=actionMessage(spec,'send',{name:'continue',params:{step:2}},'Continue',{note:'hello',key:'synthetic-secret',token:'synthetic-token'});
  expect(text).toBe('json-render action: continue\nelement: send\nlabel: Continue\nparams: {\n  "step": 2\n}\nformState: {\n  "note": "hello"\n}');
  expect(text).not.toContain('synthetic');
 });
 it('resolves SecretInput and secret.set writes with names the engine accepts',()=>{
  expect(secretInputWrite('key',{key:'X_API_KEY'},{},'v1')).toEqual({name:'X_API_KEY',value:'v1'});
  expect(secretInputWrite('key',{key:'X_API_KEY',valueField:'token'},{token:'v2'},'')).toEqual({name:'X_API_KEY',value:'v2'});
  expect(secretInputWrite('key',{key:'bad key'},{},'v')).toEqual({error:'This form names the secret with characters secrets cannot use.'});
  expect(secretInputWrite('key',{},{},'v')).toEqual({error:'This form does not name the secret.'});
  expect(secretInputWrite('key',{key:'K'},{},'')).toEqual({error:'Enter a value before saving.'});
  expect(secretActionWrite({name:'secret.set',params:{key:'TOKEN',valueField:'token'}},{token:'v3'})).toEqual({name:'TOKEN',value:'v3'});
  expect(secretActionWrite({name:'secret.set',params:{key:'TOKEN'}},{only:'v4'})).toEqual({name:'TOKEN',value:'v4'});
  expect(secretActionWrite({name:'secret.set',params:{key:'TOKEN'}},{a:'1',b:'2'})).toEqual({error:'Enter a value before saving.'});
 });
});

describe('messageParts',()=>{
 it('gives only agent messages interactive blocks and secret forms',()=>{
  const text='Pick one:\n'+fence('{"root":"a","elements":{"a":{"type":"Section"}}}')+'\n<orgops-secret-input key="K"></orgops-secret-input>';
  expect(messageParts(text,'agent').map(part=>part.kind)).toEqual(['text','json-render','secret-input']);
  expect(messageParts(text,'human')).toEqual([{kind:'text',text}]);
 });
});

describe('action replies',()=>{
 const spec:JsonRenderSpec={root:'p',elements:{p:{type:'Page'},choice:{type:'ChoiceList'},tools:{type:'IntegrationPicker'},note:{type:'Question'}}};
 const sent=actionMessage(spec,'ping',{name:'ping',params:{step:1}},'  Ping the\nagent ',{choice:'Charts',tools:['Slack','Trello'],note:''});
 it('reads back what an action button sent: the label and the answers given',()=>{
  expect(parseActionReply(sent)).toEqual({name:'ping',element:'ping',label:'Ping the agent',answers:[['choice','Charts'],['tools','Slack, Trello']]});
  expect(actionReplySummary(parseActionReply(sent)!)).toBe('Clicked “Ping the agent”');
 });
 it('reads upstream’s format without a label and leaves other text alone',()=>{
  const upstream='json-render action: continue\nelement: go\nparams: {}\nformState: {}';
  expect(parseActionReply(upstream)).toEqual({name:'continue',element:'go',label:'',answers:[]});
  expect(actionReplySummary(parseActionReply(upstream)!)).toBe('Sent action “continue”');
  expect(parseActionReply('json-render action: x')).toBeNull();
  expect(parseActionReply('json-render action: x\nelement: y\nparams: {}\nformState: not json')).toBeNull();
  expect(parseActionReply('Please run json-render action: x')).toBeNull();
 });
 it('gives replies and quotes a one-line excerpt instead of raw blocks and action text',()=>{
  const [agent,human]=buildTimeline([
   {id:'a1',type:'message.created',source:'agent:Pip',payload:{text:'Here is the playground\n'+fence(JSON.stringify(SPEC))},createdAt:1},
   {id:'h1',type:'message.created',source:'human:synthetic-owner',payload:{text:sent},createdAt:2},
  ],{currentUsername:'synthetic-owner'});
  expect(agent?.kind==='message'&&messageExcerpt(agent)).toBe('Here is the playground [interactive block]');
  expect(human?.kind==='message'&&messageExcerpt(human)).toBe('Clicked “Ping the agent” · choice: Charts · tools: Slack, Trello');
  expect(human?.kind==='message'&&plainMessageText(human.text,'human')).toBe(sent);
 });
 it('keeps an agent’s block as a placeholder in plain text and a human’s fence as written',()=>{
  const text='See:\n'+fence('{"root":"a","elements":{"a":{"type":"Section"}}}');
  expect(plainMessageText(text,'agent')).toBe('See:\n[interactive block]');
  expect(plainMessageText(text,'human')).toBe(text);
 });
});
