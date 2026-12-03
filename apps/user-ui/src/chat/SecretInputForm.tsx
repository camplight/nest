// The inline secret form of an agent message (spec 7.6). The value goes straight to the engine's secrets API as a
// private secret for the agent that posted the form, through the Nest gateway's engine forward. It lives only in the
// password field: it is cleared after a save, never shown again and never written to the chat, a draft or storage.
// The engine accepts a private secret only from the agent's owner, so other members see a 403 explained.
import {useId,useRef,useState,type FormEvent,type RefObject} from 'react';
import {LockKeyholeIcon} from 'lucide-react';
import {apiErrorStatus,apiFetch,getApiHeaders} from '../api';
import {KEY_RE,type SecretInputSpec} from './secret-input';
import {Button} from './ui/button';
import {cn} from './ui/lib/utils';

export type SecretSaveResult={status:'saved'}|{status:'forbidden'}|{status:'failed';message:string};
export type SecretFormStatus={tone:'success'|'error';text:string};
type Fetcher=(path:string,init?:RequestInit)=>Promise<Response>;

/** The engine's POST /api/secrets body: a private secret named after the form's key, for the posting agent. */
export const secretInputPayload=(spec:SecretInputSpec,agent:string,value:string)=>
 ({name:spec.key,scopeType:'private' as const,scopeId:agent,value});

// The engine answers {"error":"…"}; the message never includes the value.
function failure(error:unknown):string{
 const detail=error instanceof Error?error.message:'';
 try{
  const parsed=JSON.parse(detail) as {error?:unknown};
  if(typeof parsed.error==='string'&&parsed.error.trim())return parsed.error.trim();
 }catch{/* plain text body */}
 return detail.trim()||'Unable to save the secret right now.';
}

export function createSecretSaver(fetcher:Fetcher=apiFetch){
 return async(spec:SecretInputSpec,agent:string,value:string):Promise<SecretSaveResult>=>{
  try{
   await fetcher('/api/secrets',{method:'POST',headers:getApiHeaders(),body:JSON.stringify(secretInputPayload(spec,agent,value))});
   return {status:'saved'};
  }catch(error){
   return apiErrorStatus(error)===403?{status:'forbidden'}:{status:'failed',message:failure(error)};
  }
 };
}

export function secretSaveStatus(result:SecretSaveResult,agent:string,key=''):SecretFormStatus{
 if(result.status==='saved')return {tone:'success',text:key?`Saved ${key} for ${agent}.`:`Saved for ${agent}.`};
 if(result.status==='forbidden')return {tone:'error',text:`Only ${agent}'s owner can save this secret.`};
 return {tone:'error',text:`Could not save this secret: ${result.message}`};
}

// The input is uncontrolled: React never mirrors the value into a DOM attribute or into state, and the form reads it
// only on submit. `filled` drives the submit button.
// When the agent named no key, `name` is what the person typed; it is not secret, so it is ordinary state.
export type SecretInputViewProps={
 spec:SecretInputSpec;agent:string;filled:boolean;saving:boolean;status:SecretFormStatus|null;
 name?:string;onNameChange?(name:string):void;
 inputRef?:RefObject<HTMLInputElement>;onFilledChange(filled:boolean):void;onSubmit():void;
};

export function SecretInputView({spec,agent,filled,saving,status,name='',onNameChange,inputRef,onFilledChange,onSubmit}:SecretInputViewProps):JSX.Element{
 const id=useId();
 const askName=!spec.key;
 const key=askName?name.trim():spec.key;
 const nameValid=KEY_RE.test(key);
 const ready=filled&&nameValid&&!saving;
 const submit=(event:FormEvent)=>{event.preventDefault();if(ready)onSubmit();};
 return <form data-slot="secret-input" data-aui-quote-selectable="false" aria-labelledby={`${id}-title`} onSubmit={submit}
  className="my-2 flex max-w-md flex-col gap-2 rounded-xl border border-border bg-card p-3 text-sm text-card-foreground">
  <div className="flex items-center gap-2">
   <LockKeyholeIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground"/>
   <strong id={`${id}-title`} className="min-w-0 font-semibold [overflow-wrap:anywhere]">{spec.label}</strong>
  </div>
  {spec.description&&<p id={`${id}-description`} className="m-0 text-muted-foreground">{spec.description}</p>}
  {askName&&<>
   <label htmlFor={`${id}-name`} className="text-xs font-medium">Name</label>
   <input id={`${id}-name`} type="text" autoComplete="off" spellCheck={false} value={name} readOnly={saving}
    placeholder="e.g. X_API_KEY" aria-invalid={name.trim()!==''&&!nameValid} aria-describedby={`${id}-name-hint`}
    onChange={event=>onNameChange?.(event.target.value)}
    className="w-full rounded-md border border-input bg-background px-3 py-1.5 font-mono text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"/>
   <p id={`${id}-name-hint`} className="m-0 text-xs text-muted-foreground">Letters, numbers, dots, dashes and underscores.</p>
  </>}
  <label htmlFor={`${id}-value`} className="text-xs font-medium">{askName?'Value':<>Value for <code className="font-mono">{spec.key}</code></>}</label>
  <input ref={inputRef} id={`${id}-value`} type="password" autoComplete="off" spellCheck={false}
   aria-describedby={spec.description?`${id}-description ${id}-scope`:`${id}-scope`}
   placeholder="Enter secret value" readOnly={saving} onChange={event=>onFilledChange(event.target.value.length>0)}
   className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"/>
  <p id={`${id}-scope`} className="m-0 text-xs text-muted-foreground">Stored as a private secret for {agent}. It is not posted in the chat.</p>
  <div className="flex flex-wrap items-center gap-2">
   <Button type="submit" size="sm" disabled={!ready}>{saving?'Saving…':spec.submitLabel}</Button>
   <span role="status" className={cn('text-xs',status?.tone==='error'?'font-medium text-foreground':'text-muted-foreground')}>
    {status?.text}
   </span>
  </div>
 </form>;
}

const defaultSave=createSecretSaver();

export function SecretInputForm({spec,agent,save=defaultSave}:{spec:SecretInputSpec;agent:string;save?:ReturnType<typeof createSecretSaver>}):JSX.Element{
 const input=useRef<HTMLInputElement>(null);
 const [filled,setFilled]=useState(false);
 const [saving,setSaving]=useState(false);
 const [status,setStatus]=useState<SecretFormStatus|null>(null);
 const [name,setName]=useState('');
 const submit=async()=>{
  const value=input.current?.value??'';
  const key=spec.key||name.trim();
  if(!value||!KEY_RE.test(key))return;
  setSaving(true);
  setStatus(null);
  const result=await save({...spec,key},agent,value);
  if(result.status==='saved'){if(input.current)input.current.value='';setFilled(false);if(!spec.key)setName('');}
  setStatus(secretSaveStatus(result,agent,spec.key?'':key));
  setSaving(false);
 };
 return <SecretInputView spec={spec} agent={agent} filled={filled} saving={saving} status={status} inputRef={input}
  name={name} onNameChange={next=>{setName(next);if(status)setStatus(null);}}
  onFilledChange={next=>{setFilled(next);if(status)setStatus(null);}} onSubmit={()=>void submit()}/>;
}
