import {describe,expect,it,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {createSecretSaver,SecretInputView,secretInputPayload,secretSaveStatus,type SecretFormStatus} from './SecretInputForm';
import type {SecretInputSpec} from './secret-input';

// Synthetic fixture values only.
const spec:SecretInputSpec={key:'SYNTHETIC_API_KEY',label:'Set the synthetic key',submitLabel:'Store it',description:'Stored only for this agent.'};
const VALUE='synthetic-secret-value';
const refusal=(status:number,body:string)=>Object.assign(new Error(body),{status});

describe('secret form submission',()=>{
 it('posts a private secret for the posting agent to the engine secrets API',async()=>{
  const fetcher=vi.fn(async()=>new Response('{"id":"s1"}',{status:201}));
  expect(await createSecretSaver(fetcher)(spec,'Pip',VALUE)).toEqual({status:'saved'});
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [path,init]=fetcher.mock.calls[0] as unknown as [string,RequestInit];
  expect(path).toBe('/api/secrets');
  expect(init.method).toBe('POST');
  expect(JSON.parse(String(init.body))).toEqual({name:'SYNTHETIC_API_KEY',scopeType:'private',scopeId:'Pip',value:VALUE});
  expect(secretInputPayload(spec,'Pip',VALUE)).toEqual({name:'SYNTHETIC_API_KEY',scopeType:'private',scopeId:'Pip',value:VALUE});
 });
 it('explains a 403 as the agent owner rule',async()=>{
  const result=await createSecretSaver(async()=>{throw refusal(403,'{"error":"Forbidden"}');})(spec,'Pip',VALUE);
  expect(result).toEqual({status:'forbidden'});
  expect(secretSaveStatus(result,'Pip')).toEqual({tone:'error',text:"Only Pip's owner can save this secret."});
 });
 it('reports other failures with the engine message',async()=>{
  const result=await createSecretSaver(async()=>{throw refusal(400,'{"error":"scopeId contains invalid characters"}');})(spec,'Pip',VALUE);
  expect(result).toEqual({status:'failed',message:'scopeId contains invalid characters'});
  expect(secretSaveStatus(result,'Pip').text).toBe('Could not save this secret: scopeId contains invalid characters');
  expect(await createSecretSaver(async()=>{throw new Error('');})(spec,'Pip',VALUE))
   .toEqual({status:'failed',message:'Unable to save the secret right now.'});
 });
 it('confirms a save for the agent',()=>{
  expect(secretSaveStatus({status:'saved'},'Pip')).toEqual({tone:'success',text:'Saved for Pip.'});
 });
});

describe('SecretInputView',()=>{
 const render=(props:{filled?:boolean;saving?:boolean;status?:SecretFormStatus|null}={})=>renderToStaticMarkup(
  <SecretInputView spec={spec} agent="Pip" filled={props.filled??false} saving={props.saving??false} status={props.status??null}
   onFilledChange={()=>undefined} onSubmit={()=>undefined}/>);
 it('renders an accessible password form for the agent',()=>{
  const html=render();
  expect(html).toContain('<form');
  expect(html).toContain('Set the synthetic key');
  expect(html).toContain('Stored only for this agent.');
  expect(html).toContain('Stored as a private secret for Pip.');
  expect(html).toMatch(/<label for="([^"]+)-value"[^>]*>Value for <code[^>]*>SYNTHETIC_API_KEY<\/code><\/label><input id="\1-value" type="password"/);
  expect(html).toContain('data-aui-quote-selectable="false"');
  expect(html).toContain('role="status"');
  expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""[^>]*>Store it<\/button>/);
  expect(html).not.toContain('value=');
 });
 it('enables submit once filled and shows saving and status text',()=>{
  expect(render({filled:true})).not.toMatch(/<button[^>]*disabled=""/);
  expect(render({filled:true,saving:true})).toContain('Saving…');
  expect(render({status:{tone:'success',text:'Saved for Pip.'}})).toContain('Saved for Pip.');
  expect(render({status:{tone:'error',text:"Only Pip's owner can save this secret."}})).toContain('Only Pip&#x27;s owner can save this secret.');
 });
 it('asks for a valid name when the agent named no key',()=>{
  const open:SecretInputSpec={key:'',label:'Add a secret',submitLabel:'Save secret',description:''};
  const view=(name:string,filled=true)=>renderToStaticMarkup(<SecretInputView spec={open} agent="Pip" filled={filled} saving={false} status={null}
   name={name} onNameChange={()=>undefined} onFilledChange={()=>undefined} onSubmit={()=>undefined}/>);
  expect(view('')).toMatch(/<label for="([^"]+)-name"[^>]*>Name<\/label><input id="\1-name" type="text"/);
  expect(view('')).toMatch(/<button[^>]*disabled=""[^>]*>Save secret<\/button>/);
  expect(view('bad name!')).toContain('aria-invalid="true"');
  expect(view('bad name!')).toMatch(/<button[^>]*disabled=""/);
  expect(view('X_API_KEY')).not.toMatch(/<button[^>]*disabled=""/);
  expect(view('X_API_KEY',false)).toMatch(/<button[^>]*disabled=""/);
  // Named-key forms keep the fixed name and no name field.
  expect(render({filled:true})).not.toContain('-name"');
 });
 it('names the saved key when the person chose it',()=>{
  expect(secretSaveStatus({status:'saved'},'Pip','X_API_KEY').text).toBe('Saved X_API_KEY for Pip.');
 });
});

describe('MessageBody',()=>{
 const ORGOPS='<orgops-secret-input key="SYNTHETIC_API_KEY" label="Set the synthetic key"></orgops-secret-input>';
 const body=async(source:string,text:string)=>{
  vi.stubGlobal('window',{location:{origin:'https://nest.example'}});
  try{
   const [{MessageBody},{buildTimeline}]=await Promise.all([import('./MessageBody'),import('./timeline')]);
   const [item]=buildTimeline([{id:'m1',type:'message.created',source,payload:{text},createdAt:1}],{currentUsername:'synthetic-owner'});
   if(item?.kind!=='message')throw new Error('expected a message');
   return renderToStaticMarkup(<MessageBody item={item} channelId="c1" core={{} as never} onPreviewDemo={()=>undefined}
    onFocusMessage={()=>undefined} onQuote={()=>undefined}/>);
  }finally{vi.unstubAllGlobals();}
 };
 it('renders the form in an agent message, for that agent',async()=>{
  const html=await body('agent:Pip',`Please add it:\n${ORGOPS}`);
  expect(html).toContain('Please add it:');
  expect(html).toContain('type="password"');
  expect(html).toContain('Stored as a private secret for Pip.');
  expect(html).not.toContain('orgops-secret-input');
 });
 it('never renders a form in a human message',async()=>{
  const html=await body('human:synthetic-owner',ORGOPS);
  expect(html).not.toContain('<form');
  expect(html).toContain('&lt;orgops-secret-input');
 });
});
