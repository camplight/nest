// json-render blocks in agent messages (spec 7.7). OrgOps' json-render skill asks an agent to reply with a fenced
// ```json-render block holding {root, elements}; upstream's user UI renders it as interactive UI. Nest ports the same
// element vocabulary with three deliberate differences:
// - Secrets (SecretInput, secret.set actions) are always private secrets of the agent that posted the block; the
//   block's scopeType/scopeId are ignored, as for the inline secret form (spec 7.6).
// - An action never carries a secret: fields that feed a secret are left out of the action's form state.
// - Actions are sent with Nest's message route to the posting agent, as a reply to the block.
// BarGraph and LineGraph are drawn with Recharts (loaded lazily) over an accessible data table.
import {KEY_RE,secretInputPlaceholder,splitSecretInputs,type SecretInputPart} from './secret-input';
import type {AuthorKind,TimelineItem} from './timeline';

export type JsonRenderPart={kind:'text';text:string}|{kind:'json-render';specText:string};
export type JsonRenderElement={type?:string;props?:Record<string,unknown>;children?:unknown;slots?:Record<string,unknown>;[key:string]:unknown};
export type JsonRenderSpec={root:string|null;elements:Record<string,JsonRenderElement>};
export type FormValues=Record<string,string|string[]>;
export type JsonRenderAction={name?:string;type?:string;params?:Record<string,unknown>;payload?:Record<string,unknown>};

// The same fence rule as upstream's splitJsonRenderMarkdown: an info string starting with json-render, closed by the
// same fence, or running to the end of the message while it is still streaming.
const FENCE_RE=/(^|\n)([ \t]{0,3})(`{3,}|~{3,})[ \t]*([^\n`]*)\n([\s\S]*?)(?:\n\2\3[ \t]*(?=\n|$)|$)/g;

/** The message split into text and json-render blocks; other code blocks stay in the text. */
export function splitJsonRender(text:string):JsonRenderPart[]{
 const parts:JsonRenderPart[]=[];
 let cursor=0;
 for(const match of text.matchAll(FENCE_RE)){
  if(!/^json-render(?:\s|$)/i.test((match[4]??'').trim()))continue;
  const start=(match.index??0)+(match[1]??'').length;
  if(start>cursor)parts.push({kind:'text',text:text.slice(cursor,start)});
  parts.push({kind:'json-render',specText:(match[5]??'').trim()});
  cursor=(match.index??0)+match[0].length;
 }
 if(!parts.length)return [{kind:'text',text}];
 if(cursor<text.length)parts.push({kind:'text',text:text.slice(cursor)});
 return parts.filter(part=>part.kind==='json-render'||part.text.trim().length>0);
}

/** A message as text, json-render blocks and secret forms. Only an agent's message holds either kind of UI. */
export function messageParts(text:string,authorKind:AuthorKind):(JsonRenderPart|SecretInputPart)[]{
 const blocks:JsonRenderPart[]=authorKind==='agent'?splitJsonRender(text):[{kind:'text',text}];
 return blocks.flatMap<JsonRenderPart|SecretInputPart>(block=>block.kind==='json-render'?[block]:splitSecretInputs(block.text,authorKind));
}

export const JSON_RENDER_PLACEHOLDER='[interactive block]';

/** The message as text that may leave the page: each json-render block and secret form becomes its placeholder. */
export function plainMessageText(text:string,authorKind:AuthorKind):string{
 const parts=messageParts(text,authorKind);
 if(parts.every(part=>part.kind==='text'))return text;
 return parts.map(part=>part.kind==='text'?part.text:part.kind==='json-render'?JSON_RENDER_PLACEHOLDER:secretInputPlaceholder(part.spec.key)).join('');
}

/** Copy, quote and export read a message's text through this. */
export const messagePlainText=(item:Extract<TimelineItem,{kind:'message'}>)=>plainMessageText(item.text,item.meta.authorKind);

/** A one-line excerpt for "Replying to" links and quotes: an action reply becomes its summary. */
export function messageExcerpt(item:Extract<TimelineItem,{kind:'message'}>):string{
 const reply=item.meta.authorKind==='human'?parseActionReply(item.text):null;
 const text=reply?[actionReplySummary(reply),...reply.answers.map(([id,value])=>`${id}: ${value}`)].join(' · '):messagePlainText(item);
 return text.replace(/\s+/g,' ').trim();
}

/** A parsed block, or the reason it cannot be shown (the block then renders as its JSON). */
export function parseJsonRender(specText:string):{spec:JsonRenderSpec}|{error:string}{
 let value:unknown;
 try{value=JSON.parse(specText);}catch{return {error:'This block is not valid JSON.'};}
 if(!value||typeof value!=='object'||Array.isArray(value))return {error:'A json-render block must be an object.'};
 const record=value as {root?:unknown;elements?:unknown};
 const elements=record.elements&&typeof record.elements==='object'&&!Array.isArray(record.elements)?record.elements as Record<string,JsonRenderElement>:{};
 const root=typeof record.root==='string'?record.root:Object.keys(elements)[0]??null;
 if(!root||!elements[root]||typeof elements[root]!=='object')return {error:'This block has no root element.'};
 return {spec:{root,elements}};
}

/** Both upstream shapes: element.props.{…} and legacy fields on the element itself. */
export function elementProps(element:JsonRenderElement):Record<string,unknown>{
 const flat=Object.fromEntries(Object.entries(element).filter(([key])=>!['type','props','children','slots'].includes(key)));
 const nested=element.props&&typeof element.props==='object'&&!Array.isArray(element.props)?element.props:{};
 return {...flat,...nested};
}

export function textProp(props:Record<string,unknown>|undefined,...names:string[]):string{
 for(const name of names){const value=props?.[name];if(typeof value==='string'&&value.trim())return value.trim();}
 return '';
}

export function childIds(element:JsonRenderElement):string[]{
 const ids:string[]=[];
 const collect=(value:unknown)=>{if(typeof value==='string')ids.push(value);else if(Array.isArray(value))value.forEach(collect);};
 collect(element.children);
 if(element.slots&&typeof element.slots==='object')Object.values(element.slots).forEach(collect);
 return ids;
}

export type Option={label:string;value:string;description:string};
export function options(props:Record<string,unknown>):Option[]{
 const source=props.options??props.choices??props.items;
 if(!Array.isArray(source))return [];
 const seen=new Set<string>();
 return source.flatMap(entry=>{
  if(typeof entry==='string'){const option={label:entry,value:entry,description:''};return seen.has(entry)?[]:(seen.add(entry),[option]);}
  if(!entry||typeof entry!=='object'||Array.isArray(entry))return [];
  const record=entry as Record<string,unknown>;
  const label=textProp(record,'label','title','name','text');
  const value=textProp(record,'value','id','key','label','title','name')||label;
  if(!value||seen.has(value))return [];
  seen.add(value);
  return [{label:label||value,value,description:textProp(record,'description','hint','subtitle')}];
 });
}

/** Checklist items: strings, or objects with a label/title/text. */
export function checklistItems(props:Record<string,unknown>):string[]{
 const source=props.items??props.steps;
 if(!Array.isArray(source))return [];
 return source.map(entry=>typeof entry==='string'?entry.trim():entry&&typeof entry==='object'&&!Array.isArray(entry)?textProp(entry as Record<string,unknown>,'label','title','text'):'').filter(Boolean);
}

export type ChartPoint={label:string;value:number};
/** Chart data as upstream accepts it: numbers, {label,value}, {x,y} and a few aliases. */
export function chartPoints(props:Record<string,unknown>):ChartPoint[]{
 const source=props.data??props.values??props.series;
 if(!Array.isArray(source))return [];
 return source.flatMap((entry,index)=>{
  if(typeof entry==='number')return Number.isFinite(entry)?[{label:String(index+1),value:entry}]:[];
  if(!entry||typeof entry!=='object'||Array.isArray(entry))return [];
  const record=entry as Record<string,unknown>;
  const label=textProp(record,'label','x','name','title','day')||String(index+1);
  const value=[record.value,record.y,record.amount,record.count].find((v):v is number=>typeof v==='number'&&Number.isFinite(v));
  return value===undefined?[]:[{label,value}];
 });
}

export function actionOf(props:Record<string,unknown>):JsonRenderAction|null{
 const value=props.action??props.onClick??props.submitAction;
 return value&&typeof value==='object'&&!Array.isArray(value)?value as JsonRenderAction:null;
}
export const actionName=(action:JsonRenderAction|null,label:string)=>action?.name||action?.type||label||'json_render_action';
export const isSecretAction=(name:string)=>['secret.set','secrets.set','orgops.secret.set'].includes(name.trim().toLowerCase());
const actionParams=(action:JsonRenderAction|null)=>{const value=action?.params??action?.payload;return value&&typeof value==='object'&&!Array.isArray(value)?value:{};};
const valueField=(source:Record<string,unknown>)=>textProp(source,'valueField','valueFrom','secretField');

/** Element ids whose value is a secret: every SecretInput and every field a secret.set action reads. */
export function secretFields(spec:JsonRenderSpec):Set<string>{
 const ids=new Set<string>();
 for(const [id,element] of Object.entries(spec.elements)){
  if(!element||typeof element!=='object')continue;
  const props=elementProps(element);
  if(element.type==='SecretInput'){ids.add(id);const field=valueField(props);if(field)ids.add(field);}
  if(element.type==='ActionButton'){
   const action=actionOf(props);
   if(isSecretAction(actionName(action,textProp(props,'title','label')))){
    const params=actionParams(action),field=valueField(params);
    if(field)ids.add(field);
    // Without a field, the action may take the only typed answer, so no Question answer may leave in an action.
    else if(!textProp(params,'value'))for(const [other,candidate] of Object.entries(spec.elements))if(candidate?.type==='Question')ids.add(other);
   }
  }
 }
 return ids;
}

export type SecretWrite={name:string;value:string}|{error:string};
const secretKey=(source:Record<string,unknown>):{key:string}|{error:string}=>{
 const key=textProp(source,'key','name');
 return !key?{error:'This form does not name the secret.'}:KEY_RE.test(key)?{key}:{error:'This form names the secret with characters secrets cannot use.'};
};

/** A SecretInput's save: its own field, or the field its valueField names. */
export function secretInputWrite(id:string,props:Record<string,unknown>,values:FormValues,ownValue:string):SecretWrite{
 const key=secretKey(props);
 if('error' in key)return key;
 const field=valueField(props);
 const value=field?values[field]:ownValue;
 return typeof value==='string'&&value?{name:key.key,value}:{error:'Enter a value before saving.'};
}

/** A secret.set ActionButton's save: params.value, the field params.valueField names, or the only text answer. */
export function secretActionWrite(action:JsonRenderAction|null,values:FormValues):SecretWrite{
 const params=actionParams(action);
 const key=secretKey(params);
 if('error' in key)return key;
 const field=valueField(params);
 let value=textProp(params,'value');
 if(!value&&field&&typeof values[field]==='string')value=values[field] as string;
 if(!value&&!field){const answers=Object.values(values).filter((v):v is string=>typeof v==='string'&&v.length>0);if(answers.length===1)value=answers[0];}
 return value?{name:key.key,value}:{error:'Enter a value before saving.'};
}

const stable=(value:unknown)=>{try{return JSON.stringify(value,null,2);}catch{return String(value);}};
/** The action message in upstream's text format, which agents with the json-render skill read, plus the button's
 *  label so the chat can show what was clicked. Secrets are left out. */
export function actionMessage(spec:JsonRenderSpec,elementId:string,action:JsonRenderAction|null,label:string,values:FormValues):string{
 const hidden=secretFields(spec);
 const formState=Object.fromEntries(Object.entries(values).filter(([id])=>!hidden.has(id)));
 const title=label.replace(/\s+/g,' ').trim();
 return [`json-render action: ${actionName(action,label)}`,`element: ${elementId}`,...title?[`label: ${title}`]:[],`params: ${stable(actionParams(action))}`,`formState: ${stable(formState)}`].join('\n');
}

export type ActionReply={name:string;element:string;label:string;answers:[string,string][]};
const ACTION_REPLY_RE=/^json-render action: (.+)\nelement: (.*)\n(?:label: (.*)\n)?params: [\s\S]*?\nformState: ([\s\S]*)$/;

/** A message an action button sent (actionMessage, or upstream's format without a label), with its non-empty answers. */
export function parseActionReply(text:string):ActionReply|null{
 const match=ACTION_REPLY_RE.exec(text.trim());
 if(!match)return null;
 let formState:unknown;
 try{formState=JSON.parse(match[4]??'');}catch{return null;}
 if(!formState||typeof formState!=='object'||Array.isArray(formState))return null;
 const answers=Object.entries(formState).flatMap<[string,string]>(([id,value])=>{
  const shown=Array.isArray(value)?value.filter(entry=>typeof entry==='string'&&entry.trim()).join(', '):typeof value==='string'?value.trim():'';
  return shown?[[id,shown]]:[];
 });
 return {name:(match[1]??'').trim(),element:(match[2]??'').trim(),label:(match[3]??'').trim(),answers};
}

export const actionReplySummary=(reply:ActionReply)=>reply.label?`Clicked “${reply.label}”`:`Sent action “${reply.name}”`;
