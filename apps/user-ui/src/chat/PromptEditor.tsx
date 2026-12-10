import {useRef,useState,type FormEvent} from 'react';
import {apiFetch,getApiHeaders} from '../api';
import type {TimelineItem} from './timeline';

// Keep a revision separate from the composer: opening/cancelling it never destroys a draft.
export function PromptEditor({item,channelId,onCancel,onSent}:{
 item:Extract<TimelineItem,{kind:'message'}>;channelId:string;onCancel():void;onSent():void;
}){
 const [text,setText]=useState(item.text),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const request=useRef<{text:string;id:string}|null>(null);
 const inFlight=useRef(false);
 async function submit(event:FormEvent){
  event.preventDefault();
  const revised=text.trim();
  if(!revised||inFlight.current)return;
  inFlight.current=true;setBusy(true);setError('');
  if(request.current?.text!==revised)request.current={text:revised,id:crypto.randomUUID()};
  try{
   await apiFetch('/api/messages',{method:'POST',headers:getApiHeaders(),body:JSON.stringify({
    id:request.current.id,channelId,text:revised,revisionOf:item.id,attachments:item.attachments,
   })});
  }catch(cause){
   let message=cause instanceof Error?cause.message:'Could not regenerate. Try again.';
   try{message=JSON.parse(message).error??message;}catch{/* Plain-text network error. */}
   setError(message);inFlight.current=false;setBusy(false);return;
  }
  inFlight.current=false;setBusy(false);onSent();
 }
 return <form className="prompt-editor" onSubmit={submit} aria-label="Edit prompt" data-aui-quote-selectable="false" onKeyDown={event=>{
  if(event.key==='Escape'&&!busy){event.preventDefault();onCancel();}
 }}>
  <label>Edit prompt<textarea autoFocus aria-label="Edit prompt text" value={text} maxLength={32000} disabled={busy} onChange={event=>setText(event.target.value)} rows={5}/></label>
  <p>Sends a revised prompt for a new answer. Earlier messages stay in the conversation.</p>
  {item.meta.targetAgents.length>0&&<p>To {item.meta.targetAgents.map(name=>'@'+name).join(', ')}</p>}
  {item.attachments.length>0&&<p>Keeping {item.attachments.length} attachment{item.attachments.length===1?'':'s'}.</p>}
  {error&&<p role="alert">{error}</p>}
  <div className="prompt-editor-actions"><button type="button" disabled={busy} onClick={onCancel}>Cancel</button><button type="submit" disabled={busy||!text.trim()}>{busy?'Regenerating…':'Save and regenerate'}</button></div>
 </form>;
}
