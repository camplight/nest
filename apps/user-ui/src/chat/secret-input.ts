// Inline secret input forms in agent messages (spec 7.6). OrgOps' secrets skill asks an agent to reply with
// <orgops-secret-input key="…" label="…" submit-label="…" description="…"></orgops-secret-input>; Nest's earlier
// agents used <nest-secret-input>. Only agent messages render a form. The form stores the value as a private secret
// for the agent that posted it; `package` is ignored because the engine rejects new package secrets. The value never
// enters the message, so copy, quote, reply excerpts and export show a placeholder in place of each form.
import type {AuthorKind,TimelineItem} from './timeline';

// An empty key means the agent left the name to the person (as OrgOps' admin chat allows); the form then asks for it.
export type SecretInputSpec={key:string;label:string;submitLabel:string;description:string};
export type SecretInputPart={kind:'text';text:string}|{kind:'secret-input';spec:SecretInputSpec};

const TAG_RE=/<(orgops|nest)-secret-input\b((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(?:\/>|>\s*<\/\1-secret-input\s*>)/gi;
const ATTR_RE=/([^\s=>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
// The engine's scope ids and environment variable names; anything else stays as text.
export const KEY_RE=/^[A-Za-z0-9._-]{1,160}$/;
const ENTITIES:Record<string,string>={amp:'&',quot:'"',apos:"'",lt:'<',gt:'>','#39':"'"};
const decode=(value:string)=>value.replace(/&(amp|quot|apos|lt|gt|#39);/g,(_,name:string)=>ENTITIES[name]);

function attributes(raw:string):Map<string,string>{
 const attrs=new Map<string,string>();
 for(const match of raw.matchAll(ATTR_RE)){
  const name=match[1].toLowerCase();
  if(!attrs.has(name))attrs.set(name,decode(match[2]??match[3]??match[4]??'').trim());
 }
 return attrs;
}

function spec(raw:string):SecretInputSpec|null{
 const attrs=attributes(raw);
 const key=attrs.get('key')??'';
 if(key&&!KEY_RE.test(key))return null;
 return {
  key,
  label:(attrs.get('label')||(key?`Set ${key}`:'Add a secret')).slice(0,160),
  submitLabel:(attrs.get('submit-label')||'Save secret').slice(0,48),
  description:(attrs.get('description')??'').slice(0,280),
 };
}

// Fenced blocks (unclosed ones run to the end) and inline code spans: a tag there is an example, not a form.
const FENCE_RE=/^ {0,3}(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:\n {0,3}\1[`~]*[ \t]*(?=\n|$)|$)|$)/gm;
const INLINE_CODE_RE=/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g;
function codeRanges(text:string):[number,number][]{
 const ranges:[number,number][]=[];
 for(const match of text.matchAll(FENCE_RE))ranges.push([match.index??0,(match.index??0)+match[0].length]);
 const inside=(at:number)=>ranges.some(([start,end])=>at>=start&&at<end);
 for(const match of text.matchAll(INLINE_CODE_RE)){
  const start=match.index??0;
  if(!inside(start))ranges.push([start,start+match[0].length]);
 }
 return ranges;
}

/** The message split into text and forms. A human's or system message is always one text part. */
export function splitSecretInputs(text:string,authorKind:AuthorKind):SecretInputPart[]{
 if(authorKind!=='agent')return [{kind:'text',text}];
 const parts:SecretInputPart[]=[];
 let cursor=0;
 const code=codeRanges(text);
 for(const match of text.matchAll(TAG_RE)){
  const at=match.index??0;
  if(code.some(([start,end])=>at>=start&&at<end))continue;
  const found=spec(match[2]??'');
  if(!found)continue;
  const start=match.index??0;
  if(start>cursor)parts.push({kind:'text',text:text.slice(cursor,start)});
  parts.push({kind:'secret-input',spec:found});
  cursor=start+match[0].length;
 }
 if(cursor<text.length)parts.push({kind:'text',text:text.slice(cursor)});
 const kept=parts.filter(part=>part.kind==='secret-input'||part.text.trim().length>0);
 return kept.length?kept:[{kind:'text',text}];
}

export const secretInputPlaceholder=(key:string)=>`[secret input${key?`: ${key}`:''}]`;

/** The message as text that may leave the page: each form becomes its placeholder. */
export function secretInputPlainText(text:string,authorKind:AuthorKind):string{
 const parts=splitSecretInputs(text,authorKind);
 if(parts.every(part=>part.kind==='text'))return text;
 return parts.map(part=>part.kind==='text'?part.text:secretInputPlaceholder(part.spec.key)).join('');
}

/** Copy, quote, reply excerpts and export read a message's text through this. */
export const messagePlainText=(item:Extract<TimelineItem,{kind:'message'}>)=>secretInputPlainText(item.text,item.meta.authorKind);
