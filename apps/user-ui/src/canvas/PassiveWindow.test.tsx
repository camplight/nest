import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ActiveWindowBody,PassiveChat,PassiveWindow,conversationEmpty,passiveActivation,pressOnScrollbar} from './PassiveWindow';
import type {Channel} from '../types';

// The real composer needs a browser (its stores have no server snapshot); this one shows what the window hands it.
vi.mock('../chat/ChatComposer',()=>({
  ComposerSessionProvider:({options,children}:{options:{userId:string|null;canPost:boolean;channel:{id:string}|null};children:unknown})=>
    <div data-session={`${options.channel?.id}:${options.canPost}`}>{children as never}</div>,
  ChatComposer:(props:{conversationName:string;voice?:boolean;stop?:unknown})=>
    <div className="nest-chat-composer" data-name={props.conversationName} data-voice={String(props.voice)} data-stop={String(Boolean(props.stop))}>Attach files</div>,
}));
import type {ChannelEventsCore,ChannelEventsSnapshot} from '../chat/channel-events';
import type {EventRow} from '../types';

const message:EventRow={id:'e1',type:'message.created',source:'agent:Pip',channelId:'c1',createdAt:1000,payload:{text:'Launch notes are drafted'}};
const snapshot:ChannelEventsSnapshot={channelId:'c1',events:[message],detachedIds:new Set(),loading:false,loadingOlder:false,hasOlder:false,error:null};
// Only what a read-only thread reads: the snapshot, a subscription and older pages.
const core={snapshot:()=>snapshot,subscribe:()=>()=>{},loadOlder:async()=>{}} as unknown as ChannelEventsCore;
const noop=()=>{};
const bounds={left:16,top:16,right:1200,bottom:800};

describe('PassiveWindow',()=>{
  // Message bodies read the page origin (demo links); the node test run has no window.
  beforeEach(()=>{
    vi.stubGlobal('window',{location:{origin:'http://localhost'}});
    // renderToStaticMarkup warns that layout effects do nothing on the server; that is expected here.
    const original=console.error;
    vi.spyOn(console,'error').mockImplementation((...args:unknown[])=>{if(!String(args[0]).includes('useLayoutEffect does nothing on the server'))original(...args);});
  });
  afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
  const channel={id:'c1',name:'Launch',participants:[{subscriberType:'AGENT',subscriberId:'Pip'}]} as unknown as Channel;
  const chat=(activate:()=>void)=><PassiveChat core={core} channelId="c1" channel={channel} userId="" username="mate" agents={[]} title="Launch"
    chat={{flowsFor:()=>undefined,canStop:false,voice:true}} onActivate={activate}/>;
  const render=(over:Partial<Parameters<typeof PassiveWindow>[0]>={})=>renderToStaticMarkup(<PassiveWindow win={{channelId:'c1',x:40,y:60}} bounds={bounds} zIndex={22} title="Launch"
    sub={<p className="canvas-chat-sub">in Spring · sees 2 contexts</p>} controls={{split:true,schedule:true,connect:true,rename:false}} chat={chat}
    onActivate={noop} onControl={noop} onSplit={noop} onOpenRegular={noop} onClose={noop} onMove={noop} onResize={noop} {...over}/>);
  it('a resized window carries its size and a corner grip; a default one only the grip',()=>{
    const sized=render({win:{channelId:'c1',x:40,y:60,w:600,h:700}});
    expect(sized).toContain('data-sized="true"');
    expect(sized).toContain('--win-h:700px');
    expect(sized).toContain('--win-w:600px');
    expect(sized.match(/class="canvas-chat-grip"/g)).toHaveLength(1);
    const plain=render();
    expect(plain).not.toContain('data-sized');
    expect(plain).not.toContain('--win-h');
    expect(plain.match(/class="canvas-chat-grip"/g)).toHaveLength(1);
  });
  it('looks like the active window: its header controls, sub-line, and App\'s chat workspace with the real message box',()=>{
    const html=render({top:<div className="setup-marker">Setup</div>});
    expect(html).toContain('class="canvas-chat is-passive"');
    expect(html).toContain('in Spring · sees 2 contexts');
    for(const name of ['Split screen','Schedule or trigger','Connect: pass results','Huddle','Open in the regular chat view','More chat actions'])expect(html).toContain(`aria-label="${name}`);
    expect(html).toContain('aria-label="Close chat Launch"');
    expect(html).toContain('setup-marker');
    // App's chat workspace structure, so the canvas's rules for it apply alike.
    expect(html).toMatch(/<section class="workspace"><div class="artifact-chat-layout"><section class="chat-stack"/);
    expect(html).toContain('Launch notes are drafted');
    // The real composer, on its own session for this chat.
    expect(html).toContain('data-session="c1:true"');
    expect(html).toMatch(/class="nest-chat-composer" data-name="Launch" data-voice="true" data-stop="false"/);
    expect(html).toContain('Attach files');
    expect(html).not.toContain('Click to reply');
    expect(html).not.toContain('aria-modal');
    // In the Tab order, so the keyboard can reach it and activate it with Enter or Space.
    expect(html).toContain('tabindex="0"');
  });
  it('wears its card\'s area tint, and none for a chat outside every area',()=>{
    expect(render({tint:'muff'})).toMatch(/class="canvas-chat is-passive"[^>]*data-tint="muff"/);
    expect(render()).not.toContain('data-tint');
  });
  it('keeps the message box and the Setup line out of reach (the working box is the active window\'s)',()=>{
    const html=render({top:<button type="button">Run now</button>});
    expect(html.match(/class="canvas-chat-inert" aria-hidden="true" inert=""/g)).toHaveLength(2);
  });
  it('offers rename on the title when the chat is the person\'s, and leaves out what the chat has none of',()=>{
    expect(render({controls:{split:false,schedule:false,connect:false,rename:true}})).toContain('class="canvas-chat-rename"');
    const html=render({controls:{split:false,schedule:false,connect:false,rename:false}});
    expect(html).not.toContain('canvas-chat-rename');
    expect(html).not.toContain('Split screen');
    expect(html).not.toContain('Schedule or trigger');
    expect(html).not.toContain('Connect: pass results');
    expect(html).toContain('aria-label="Huddle: Launch"');
  });
});

describe('ActiveWindowBody',()=>{
  it('shows the passive thread until ready',()=>{
    const passive=<div className="passive-marker"/>;
    const waiting=renderToStaticMarkup(<ActiveWindowBody ready={false} passive={passive}><p>composer</p></ActiveWindowBody>);
    expect(waiting).toContain('passive-marker');
    expect(waiting).not.toContain('composer');
    const ready=renderToStaticMarkup(<ActiveWindowBody ready passive={passive}><p>composer</p></ActiveWindowBody>);
    expect(ready).toContain('composer');
    expect(ready).not.toContain('passive-marker');
  });
});

describe('passiveActivation',()=>{
  const section={};
  const fake=(target:object,key?:string)=>({target,currentTarget:section,key,preventDefault:vi.fn()}) as never;
  it('never activates on focus, so Tab passes through without swapping windows',()=>{
    expect(passiveActivation(vi.fn())).not.toHaveProperty('onFocus');
  });
  it('activates on Enter or Space while the window itself is focused only',()=>{
    const onActivate=vi.fn(),{onKeyDown}=passiveActivation(onActivate);
    onKeyDown(fake({},'Enter'));
    onKeyDown(fake(section,'a'));
    expect(onActivate).not.toHaveBeenCalled();
    onKeyDown(fake(section,'Enter'));
    onKeyDown(fake(section,' '));
    expect(onActivate).toHaveBeenCalledTimes(2);
  });
});

describe('conversationEmpty',()=>{
  const at=(events:EventRow[],loading=false)=>({...snapshot,events,loading});
  it('is empty once loaded with no message or agent activity',()=>{
    expect(conversationEmpty(at([]))).toBe(true);
    expect(conversationEmpty(at([{...message,id:'j',type:'channel.participant.added'}]))).toBe(true);
  });
  it('is not empty while loading, or with a message or a trace event',()=>{
    expect(conversationEmpty(at([],true))).toBe(false);
    expect(conversationEmpty(at([message]))).toBe(false);
    expect(conversationEmpty(at([{...message,id:'t',type:'agent.turn.started'}]))).toBe(false);
  });
});

describe('pressOnScrollbar',()=>{
  // A 300 x 400 thread at (100, 50) with a 12 px scrollbar on the right: its client box is 288 px wide.
  const thread=(scrollHeight=1200)=>({clientLeft:0,clientTop:0,clientWidth:288,clientHeight:400,scrollWidth:288,scrollHeight,getBoundingClientRect:()=>({left:100,top:50})});
  it('is a scrollbar press only outside the client box of something that scrolls',()=>{
    expect(pressOnScrollbar(thread(),100+294,200)).toBe(true);
    expect(pressOnScrollbar(thread(),100+200,200)).toBe(false);
    expect(pressOnScrollbar(thread(400),100+294,200)).toBe(false);
  });
  it('counts a scrollbar on the left (right-to-left) by the client box offset',()=>{
    const rtl={...thread(),clientLeft:12};
    expect(pressOnScrollbar(rtl,100+6,200)).toBe(true);
    expect(pressOnScrollbar(rtl,100+20,200)).toBe(false);
  });
});
