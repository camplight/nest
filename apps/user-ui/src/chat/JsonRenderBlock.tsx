// An agent's json-render block as interactive UI (spec 7.7). Logic lives in json-render.ts; this file only renders.
// Secrets go through the inline secret form's saver (a private secret of the posting agent); actions go through
// Nest's message route to that agent as a reply to the block. A SecretInput's own field is uncontrolled, so its value
// never enters React state; a Question that feeds a secret becomes a password field.
import {lazy,Suspense,useId,useMemo,useRef,useState,type ReactNode} from 'react';
import {LayoutTemplateIcon,CheckIcon} from 'lucide-react';
import {apiErrorStatus,apiFetch,getApiHeaders} from '../api';
import {actionMessage,actionName,actionOf,chartPoints,type ChartPoint,checklistItems,childIds,elementProps,isSecretAction,options,parseJsonRender,
 secretActionWrite,secretFields,secretInputWrite,textProp,type FormValues,type JsonRenderSpec,type SecretWrite} from './json-render';
import {createSecretSaver,secretSaveStatus} from './SecretInputForm';
import {Button} from './ui/button';
import {cn} from './ui/lib/utils';

type Fetcher=(path:string,init?:RequestInit)=>Promise<Response>;
export type ActionSendResult={status:'sent'}|{status:'failed';message:string};

function failure(error:unknown,fallback:string):string{
 const detail=error instanceof Error?error.message:'';
 try{const parsed=JSON.parse(detail) as {error?:unknown};if(typeof parsed.error==='string'&&parsed.error.trim())return parsed.error.trim();}catch{/* plain text */}
 return detail.trim()||fallback;
}

/** POST /api/messages: the action as the viewer's reply to the block, delivered to the agent that posted it. */
export function createActionSender(fetcher:Fetcher=apiFetch){
 return async(input:{channelId:string;agent:string;replyTo:string;text:string}):Promise<ActionSendResult>=>{
  try{
   await fetcher('/api/messages',{method:'POST',headers:getApiHeaders(),body:JSON.stringify({id:crypto.randomUUID(),channelId:input.channelId,
    text:input.text,targetAgentName:input.agent,replyTo:input.replyTo})});
   return {status:'sent'};
  }catch(error){
   return {status:'failed',message:apiErrorStatus(error)===403?'You cannot post in this chat.':failure(error,'Could not send this choice.')};
  }
 };
}

// Recharts is downloaded only when a block contains a chart.
const JsonRenderChart=lazy(()=>import('./JsonRenderChart'));
const defaultSend=createActionSender();
const defaultSave=createSecretSaver();
// Elements nest at most this deep; a block whose children loop back stops there instead of recursing forever.
const MAX_DEPTH=12;
const CARD='flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-3 text-card-foreground';
const FIELD='w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const MUTED='m-0 text-sm text-muted-foreground';

export type JsonRenderBlockProps={
 specText:string;agent:string;channelId:string;messageId:string;
 send?:ReturnType<typeof createActionSender>;save?:ReturnType<typeof createSecretSaver>;
};

export function JsonRenderBlock({specText,agent,channelId,messageId,send=defaultSend,save=defaultSave}:JsonRenderBlockProps):JSX.Element{
 const parsed=useMemo(()=>parseJsonRender(specText),[specText]);
 if('error' in parsed)return <div data-slot="json-render" className={cn(CARD,'my-2')} role="group" aria-label="Interactive block">
  <p className="m-0 text-sm font-medium">{parsed.error}</p>
  <pre className="m-0 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 font-mono text-xs">{specText}</pre>
 </div>;
 return <JsonRenderView spec={parsed.spec} agent={agent} channelId={channelId} messageId={messageId} send={send} save={save}/>;
}

/** `framed={false}` drops the chat's frame and "Interactive block" label and lays a root Page's children out in a row, for a host that is the frame (first-day cards). */
export function JsonRenderView({spec,agent,channelId,messageId,send=defaultSend,save=defaultSave,framed=true}:{spec:JsonRenderSpec;agent:string;channelId:string;messageId:string;
 send?:ReturnType<typeof createActionSender>;save?:ReturnType<typeof createSecretSaver>;framed?:boolean}):JSX.Element{
 const uid=useId();
 const [values,setValues]=useState<FormValues>({});
 const [busy,setBusy]=useState<string|null>(null);
 const [status,setStatus]=useState<{tone:'success'|'error';text:string}|null>(null);
 const secretRefs=useRef<Record<string,HTMLInputElement|null>>({});
 const secret=useMemo(()=>secretFields(spec),[spec]);
 const setValue=(id:string,value:string|string[])=>{setValues(current=>({...current,[id]:value}));if(status)setStatus(null);};

 async function storeSecret(id:string,write:SecretWrite,clear:()=>void){
  if('error' in write){setStatus({tone:'error',text:write.error});return;}
  setBusy(id);setStatus(null);
  const result=await save({key:write.name,label:'',submitLabel:'',description:''},agent,write.value);
  if(result.status==='saved')clear();
  setStatus(secretSaveStatus(result,agent,write.name));
  setBusy(null);
 }
 async function runAction(id:string,props:Record<string,unknown>,label:string){
  const action=actionOf(props);
  if(isSecretAction(actionName(action,label))){
   const write=secretActionWrite(action,values);
   const field=textProp((action?.params??action?.payload??{}) as Record<string,unknown>,'valueField','valueFrom','secretField');
   await storeSecret(id,write,()=>{if(field)setValues(current=>({...current,[field]:''}));});
   return;
  }
  setBusy(id);setStatus(null);
  const result=await send({channelId,agent,replyTo:messageId,text:actionMessage(spec,id,action,label,values)});
  setStatus(result.status==='sent'?{tone:'success',text:`Sent “${label||actionName(action,label)}” to ${agent}.`}:{tone:'error',text:result.message});
  setBusy(null);
 }

 const render=(id:string,depth:number,path:ReadonlySet<string>):ReactNode=>{
  const element=spec.elements[id];
  if(!element||typeof element!=='object'||depth>MAX_DEPTH||path.has(id))return null;
  const next=new Set(path).add(id);
  const props=elementProps(element);
  const type=typeof element.type==='string'?element.type:'Card';
  const title=textProp(props,'title','label','heading','question');
  const description=textProp(props,'description','subtitle','body','text','helpText');
  const children=childIds(element).map(child=><Fragmentless key={child}>{render(child,depth+1,next)}</Fragmentless>);
  const head=(level:'page'|'card')=><>
   {title&&(level==='page'?<h3 className="m-0 text-base font-semibold [overflow-wrap:anywhere]">{title}</h3>:<h4 className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">{title}</h4>)}
   {description&&<p className={MUTED}>{description}</p>}
  </>;
  const field=`${uid}-${id}`;
  switch(type){
   case 'Page':return <div key={id} className={!framed&&depth===0?'flex min-w-0 flex-wrap items-center gap-2':'flex min-w-0 flex-col gap-3'}>{head('page')}{children}</div>;
   case 'Question':{
    const value=typeof values[id]==='string'?values[id] as string:'';
    const hidden=secret.has(id);
    return <div key={id} className="flex flex-col gap-1">
     <label htmlFor={field} className="text-sm font-medium">{title||'Question'}</label>
     {description&&<p id={`${field}-hint`} className={MUTED}>{description}</p>}
     {hidden?<input id={field} type="password" autoComplete="off" spellCheck={false} className={FIELD} value={value} aria-describedby={description?`${field}-hint`:undefined}
      placeholder={textProp(props,'placeholder')||'Enter a value'} onChange={event=>setValue(id,event.target.value)}/>
     :<textarea id={field} rows={3} className={FIELD} value={value} aria-describedby={description?`${field}-hint`:undefined}
      placeholder={textProp(props,'placeholder')||'Type your answer…'} onChange={event=>setValue(id,event.target.value)}/>}
    </div>;
   }
   case 'ChoiceList':case 'IntegrationPicker':{
    const multiple=type==='IntegrationPicker'||props.multiple===true;
    const current=values[id];
    const chosen=new Set(Array.isArray(current)?current:typeof current==='string'?[current]:[]);
    return <fieldset key={id} className={cn(CARD,'m-0')}>
     <legend className="px-1 text-sm font-semibold">{title||(type==='IntegrationPicker'?'Integrations':'Choose an option')}</legend>
     {description&&<p className={MUTED}>{description}</p>}
     {options(props).map(option=><label key={option.value} className="flex cursor-pointer items-start gap-2 text-sm">
      <input type={multiple?'checkbox':'radio'} name={field} className="mt-1" checked={chosen.has(option.value)} onChange={event=>{
       if(!multiple)return setValue(id,option.value);
       const nextValues=new Set(chosen);if(event.target.checked)nextValues.add(option.value);else nextValues.delete(option.value);
       setValue(id,[...nextValues]);
      }}/>
      <span className="flex min-w-0 flex-col"><span className="font-medium [overflow-wrap:anywhere]">{option.label}</span>
       {option.description&&<span className="text-muted-foreground">{option.description}</span>}</span>
     </label>)}
    </fieldset>;
   }
   case 'Checklist':return <section key={id} className={CARD}>{head('card')}
    <ul className="m-0 flex list-none flex-col gap-1 p-0">{checklistItems(props).map((item,index)=><li key={index} className="flex items-start gap-2 text-sm [overflow-wrap:anywhere]">
     <CheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground"/><span className="min-w-0">{item}</span></li>)}</ul>
    {children}</section>;
   case 'Recommendation':{
    const confidence=textProp(props,'confidence','score');
    return <section key={id} className={cn(CARD,'border-primary/40 bg-primary/5 dark:border-(--nest-accent)/50 dark:bg-(--nest-accent)/10')}>
     <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recommendation{confidence?` · ${confidence}`:''}</span>
     {head('card')}{children}</section>;
   }
   case 'BarGraph':case 'LineGraph':{
    const points=chartPoints(props);
    const table=(hidden:boolean)=><ChartTable points={points} hidden={hidden} caption={`${title||(type==='BarGraph'?'Bar chart':'Line chart')} data`}
     labelHeading={textProp(props,'xLabel','labelHeading')||'Label'} valueHeading={textProp(props,'yLabel','valueHeading')||'Value'}/>;
    // The table shows while the chart code loads and stays for screen readers once the chart is drawn.
    return <section key={id} className={CARD}>{head('card')}
     {points.length?<Suspense fallback={table(false)}>
      <JsonRenderChart kind={type==='BarGraph'?'bar':'line'} points={points}/>{table(true)}
     </Suspense>:<p className={MUTED}>No chart data.</p>}
     {children}</section>;
   }
   case 'ActionButton':{
    const action=actionOf(props);
    const secretAction=isSecretAction(actionName(action,title));
    return <div key={id}><Button type="button" size="sm" variant={secretAction?'default':'outline'} disabled={busy!==null} onClick={()=>void runAction(id,props,title)}>
     {busy===id?(secretAction?'Saving…':'Sending…'):title||action?.name||'Continue'}</Button></div>;
   }
   case 'SecretInput':{
    const own=!textProp(props,'valueField','valueFrom','secretField');
    const key=textProp(props,'key','name');
    return <section key={id} className={CARD}>{head('card')}
     {own&&<><label htmlFor={field} className="text-xs font-medium">Value{key&&<> for <code className="font-mono">{key}</code></>}</label>
      <input id={field} ref={node=>{secretRefs.current[id]=node;}} type="password" autoComplete="off" spellCheck={false} className={FIELD}
       placeholder={textProp(props,'placeholder')||'Enter secret value'} readOnly={busy===id}/></>}
     <p className="m-0 text-xs text-muted-foreground">Stored as a private secret for {agent}. It is not posted in the chat.</p>
     <div><Button type="button" size="sm" disabled={busy!==null} onClick={()=>{
      const input=secretRefs.current[id];
      void storeSecret(id,secretInputWrite(id,props,values,input?.value??''),()=>{if(input)input.value='';});
     }}>{busy===id?'Saving…':textProp(props,'submitLabel','submit-label')||'Save secret'}</Button></div>
     {children}</section>;
   }
   default:return <section key={id} className={CARD}>{head('card')}{children}</section>;
  }
 };

 return <div data-slot="json-render" data-aui-quote-selectable="false" role="group" aria-label={framed?`Interactive block from ${agent}`:`Actions from ${agent}`}
  className={framed?'my-2 flex max-w-2xl flex-col gap-3 rounded-xl border border-border bg-background p-3':'flex min-w-0 flex-col gap-1'}>
  {framed&&<div className="flex items-center gap-2 text-xs text-muted-foreground"><LayoutTemplateIcon aria-hidden="true" className="size-3.5"/>Interactive block</div>}
  {render(spec.root!,0,new Set())}
  <p role="status" className={cn('m-0 text-xs',status?.tone==='error'?'font-medium text-foreground':'text-muted-foreground')}>{status?.text}</p>
 </div>;
}

function ChartTable({points,hidden,caption,labelHeading,valueHeading}:{points:ChartPoint[];hidden:boolean;caption:string;labelHeading:string;valueHeading:string}){
 return <table className={cn('w-full border-collapse text-sm',hidden&&'sr-only')}>
  <caption className="sr-only">{caption}</caption>
  <thead><tr><th scope="col" className="border-b border-border py-1 text-left font-medium">{labelHeading}</th>
   <th scope="col" className="border-b border-border py-1 text-right font-medium">{valueHeading}</th></tr></thead>
  <tbody>{points.map((point,index)=><tr key={index}><td className="border-b border-border py-1 [overflow-wrap:anywhere]">{point.label}</td>
   <td className="border-b border-border py-1 text-right tabular-nums">{point.value.toLocaleString()}</td></tr>)}</tbody>
 </table>;
}

function Fragmentless({children}:{children:ReactNode}){return <>{children}</>;}
