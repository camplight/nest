import {describe,expect,it,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {createActionSender,JsonRenderBlock,JsonRenderView} from './JsonRenderBlock';
import JsonRenderChart from './JsonRenderChart';
import {parseActionReply} from './json-render';
import {ActionReplyChip} from './MessageBody';

const render=(spec:unknown)=>renderToStaticMarkup(<JsonRenderBlock specText={typeof spec==='string'?spec:JSON.stringify(spec)} agent="Pip" channelId="chat-1" messageId="event-1"/>);

// The shape an agent sent when asked to show its secrets (names only; synthetic values).
const SECRETS_PAGE={root:'page',elements:{
 page:{type:'Page',title:'My secrets',description:'3 keys total.',children:['sec-private']},
 'sec-private':{type:'Section',title:'Private to Pip · 2',description:'Only available to me at runtime',children:['list-private']},
 'list-private':{type:'Checklist',items:['X_API_KEY — added Dec 3, 2026','OTHER_KEY — added Nov 13, 2026']},
}};

describe('JsonRenderBlock',()=>{
 it('renders an agent’s page, sections and checklist as UI instead of JSON',()=>{
  const html=render(SECRETS_PAGE);
  expect(html).toContain('data-slot="json-render"');
  expect(html).toContain('aria-label="Interactive block from Pip"');
  expect(html).toMatch(/<h3[^>]*>My secrets<\/h3>/);
  expect(html).toMatch(/<h4[^>]*>Private to Pip · 2<\/h4>/);
  expect(html).toContain('X_API_KEY — added Dec 3, 2026');
  expect(html).not.toContain('"root"');
 });
 it('renders questions, choices, recommendations and action buttons',()=>{
  const html=render({root:'p',elements:{
   p:{type:'Page',children:['q','c','m','r','go']},
   q:{type:'Question',title:'What should I post?',placeholder:'A short note'},
   c:{type:'ChoiceList',title:'Tone',options:['Formal',{label:'Casual',description:'Short and friendly'}]},
   m:{type:'IntegrationPicker',items:['Slack','Trello']},
   r:{type:'Recommendation',title:'Post on Tuesday',confidence:'high'},
   go:{type:'ActionButton',title:'Continue',action:{name:'continue'}},
  }});
  expect(html).toMatch(/<label for="[^"]+-q"[^>]*>What should I post\?<\/label><textarea/);
  expect(html.match(/type="radio"/g)).toHaveLength(2);
  expect(html.match(/type="checkbox"/g)).toHaveLength(2);
  expect(html).toContain('Short and friendly');
  expect(html).toContain('Recommendation · high');
  expect(html).toMatch(/<button[^>]*type="button"[^>]*>Continue<\/button>/);
 });
 it('shows a chart’s data as a table while the chart loads, and says when there is no data',()=>{
  const html=render({root:'g',elements:{g:{type:'BarGraph',title:'Posts per day',data:[{label:'Mon',value:14},{label:'Tue',value:1900}]}}});
  expect(html).toContain('<table');
  expect(html).toContain('Posts per day data</caption>');
  expect(html).toMatch(/<td[^>]*>Mon<\/td><td[^>]*>14<\/td>/);
  expect(render({root:'g',elements:{g:{type:'LineGraph',title:'Empty'}}})).toContain('No chart data.');
 });
 it('keeps secret values out of the markup and hides fields that feed a secret',()=>{
  const html=render({root:'p',elements:{
   p:{type:'Page',children:['s','t','save']},
   s:{type:'SecretInput',key:'X_API_KEY',title:'X API key'},
   t:{type:'Question',title:'Token'},
   save:{type:'ActionButton',title:'Save token',action:{name:'secret.set',params:{key:'TOKEN',valueField:'t'}}},
  }});
  expect(html).toContain('Value for <code class="font-mono">X_API_KEY</code>');
  expect(html).toContain('Stored as a private secret for Pip.');
  expect(html.match(/type="password"/g)).toHaveLength(2);
  expect(html).not.toMatch(/<input[^>]*id="[^"]+-s"[^>]*value=/);
  expect(html).not.toContain('<textarea');
 });
 it('shows a block it cannot read as JSON with the reason',()=>{
  const html=render('{"root":');
  expect(html).toContain('This block is not valid JSON.');
  expect(html).toContain('{&quot;root&quot;:</pre>');
 });
 it('drops the frame and label and lays the root’s buttons in a row when the host is the frame',()=>{
  const spec={root:'p',elements:{p:{type:'Page',children:['a','b']},a:{type:'ActionButton',title:'Draft both replies'},b:{type:'ActionButton',title:'Not now'}}};
  const framed=renderToStaticMarkup(<JsonRenderView spec={spec} agent="Pip" channelId="chat-1" messageId="event-1"/>);
  expect(framed).toContain('>Interactive block</div>');
  expect(framed).toContain('class="my-2 flex max-w-2xl flex-col gap-3 rounded-xl border border-border bg-background p-3"');
  const bare=renderToStaticMarkup(<JsonRenderView spec={spec} agent="Pip" channelId="chat-1" messageId="event-1" framed={false}/>);
  expect(bare).not.toContain('Interactive block');
  expect(bare).not.toContain('rounded-xl');
  expect(bare).toContain('aria-label="Actions from Pip"');
  expect(bare).toMatch(/<div class="flex min-w-0 flex-wrap items-center gap-2"><div><button[^>]*>Draft both replies<\/button><\/div><div><button[^>]*>Not now<\/button>/);
 });
 it('stops at elements whose children loop back',()=>{
  const html=render({root:'a',elements:{a:{type:'Section',title:'A',children:['b']},b:{type:'Section',title:'B',children:['a','b']}}});
  expect(html.match(/>A<\/h4>/g)).toHaveLength(1);
  expect(html.match(/>B<\/h4>/g)).toHaveLength(1);
 });
});

describe('JsonRenderChart',()=>{
 it('draws bar and line charts with Recharts, hidden from screen readers that get the table instead',()=>{
  for(const kind of ['bar','line'] as const){
   const html=renderToStaticMarkup(<JsonRenderChart kind={kind} points={[{label:'Mon',value:14},{label:'Tue',value:19}]}/>);
   expect(html).toMatch(/^<div aria-hidden="true" class="[^"]*text-primary/);
   expect(html).toContain('recharts-responsive-container');
  }
 });
});

describe('createActionSender',()=>{
 it('sends the action as a reply to the block, delivered to the posting agent',async()=>{
  const fetcher=vi.fn(async()=>new Response('{}'));
  expect(await createActionSender(fetcher)({channelId:'chat-1',agent:'Pip',replyTo:'event-1',text:'json-render action: continue'})).toEqual({status:'sent'});
  const [path,init]=fetcher.mock.calls[0] as unknown as [string,RequestInit];
  expect(path).toBe('/api/messages');
  expect(JSON.parse(String(init.body))).toMatchObject({channelId:'chat-1',targetAgentName:'Pip',replyTo:'event-1',text:'json-render action: continue'});
  expect(JSON.parse(String(init.body)).id).toMatch(/^[0-9a-f-]{36}$/);
 });
 it('explains refusals',async()=>{
  const refuse=(status:number,body:string)=>vi.fn(async()=>{throw Object.assign(new Error(body),{status});});
  expect(await createActionSender(refuse(403,'{"error":"Forbidden"}'))({channelId:'c',agent:'Pip',replyTo:'e',text:'t'})).toEqual({status:'failed',message:'You cannot post in this chat.'});
  expect(await createActionSender(refuse(409,'{"error":"The selected agent is no longer in this conversation"}'))({channelId:'c',agent:'Pip',replyTo:'e',text:'t'}))
   .toEqual({status:'failed',message:'The selected agent is no longer in this conversation'});
 });
});

describe('ActionReplyChip',()=>{
 it('shows what was clicked and the answers, with the text the agent received under Details',()=>{
  const text='json-render action: ping\nelement: go\nlabel: Ping the agent\nparams: {}\nformState: {\n  "choice": "Charts"\n}';
  const html=renderToStaticMarkup(<ActionReplyChip reply={parseActionReply(text)!} text={text}/>);
  expect(html).toContain('Clicked “Ping the agent”');
  expect(html).toMatch(/<dt[^>]*>choice:<\/dt><dd[^>]*>Charts<\/dd>/);
  expect(html).toMatch(/<details[^>]*><summary[^>]*>Details<\/summary><pre[^>]*>json-render action: ping\nelement: go/);
  expect(html).not.toMatch(/<details[^>]*open/);
 });
});
