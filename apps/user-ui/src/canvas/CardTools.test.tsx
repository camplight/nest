import {Card} from './Card';
import {PhoneList} from './PhoneList';
import {NeedsYou} from './NeedsYou';
import type {BoardCard,CanvasBoard} from '@nest/schemas';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {CardToolButton,CardToolContext,availableTools,readCardTools,toolFitSize,fitWithTools} from './CardTools';
import {fit, toScreen} from './geometry';

const path = '/tools/reports';
const card = {channelId:'a', status:'waiting', subtitle:'One item', action:{label:'Inspect report', path:path+'?tab=top#item'}};
const response = {canvasId:'board', cards:[card]};

describe('canvas card tools', () => {
  it('fits above the composer without expanding or collapsing the viewport', () => {
    const size = {w:1200,h:600};
    expect(toolFitSize(size,500)).toEqual({w:1200,h:500});
    expect(toolFitSize(size,800)).toEqual(size);
    expect(toolFitSize(size,0).h).toBe(390);
  });

  it('keeps the first card clear of the tool rail on a wide board', () => {
    const size = {w:1294,h:776};
    const rects = [{x:70,y:50,w:1998,h:510}];
    const view = fitWithTools(rects,size,640,66);
    expect(toScreen(view,rects[0]).x).toBeCloseTo(66+24);
    expect(toScreen(view,{x:2068,y:560}).x).toBeCloseTo(size.w-24);
    expect(fitWithTools(rects,size,640,0)).toEqual(fit(rects,{w:size.w,h:640},24));
  });

  it('only accepts the operator-configured path on this board', () => {
    expect(readCardTools(response, 'board', path).get('a')).toEqual(card);
    expect(readCardTools(response, 'other', path).size).toBe(0);
    expect(readCardTools(response, 'board', '').size).toBe(0);
    expect(readCardTools({}, 'board', path).size).toBe(0);
    for (const other of ['/tools/reports-old','/tools/../tools/reports','//other/tools/reports','/\\other/tools/reports',
      '/tools/reports%2fother','/tools/reports/other','https://other.invalid/tools/reports','javascript:void(0)']) {
      const bad = {...card,action:{...card.action,path:other}};
      expect(readCardTools({...response, cards:[bad]}, 'board', path).size, other).toBe(0);
      expect(readCardTools({...response, cards:[bad]}, 'board', '//other/tools/reports').size, other).toBe(0);
    }
  });

  it('shows status and an accessible action without interpreting tool text as markup', () => {
    const html = renderToStaticMarkup(<CardToolButton tool={{...card,status:'waiting',subtitle:'<b>check</b>'}} onOpen={()=>{}}/>);
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('Inspect report');
    expect(html).toContain('&lt;b&gt;check&lt;/b&gt;');
    expect(html).toContain('data-status="waiting"');
  });
});

describe('waiting card tools', () => {
  const base = {canvasId:'board',channelId:'a',x:0,y:0,w:300,version:0,placedBy:'h',placedAt:0};
  const view:BoardCard = {...base,access:'open',title:'Release room',participants:[],projectId:null,archived:false,canManage:true,forkOf:null};
  const board:CanvasBoard = {
    canvas:{id:'board',name:'Tools',ownerId:'h',visibility:'private',role:'owner',source:'owner',workspaceRole:null,
      createdAt:0,updatedAt:0,openedAt:null,version:0},
    cards:[view],areas:[],links:[],etag:'e'
  };
  const tools = readCardTools(response, 'board', path);

  it('only surfaces actions on open, active chats an editor can see', () => {
    expect(availableTools(board,tools).size).toBe(1);
    expect(availableTools({...board,canvas:{...board.canvas,role:'view'}},tools).size).toBe(0);
    const hidden:BoardCard[] = [{...base,access:'locked',ownerLabel:'h'},{...base,access:'unavailable'},{...view,archived:true}];
    for (const card of hidden) expect(availableTools({...board,cards:[card]},tools).size).toBe(0);
  });

  it('includes tool requests in a collapsed phone group', () => {
    const html = renderToStaticMarkup(<CardToolContext.Provider value={{tools:availableTools(board,tools),open:()=>{}}}>
      <PhoneList board={board} pulses={new Map()} titles={new Map()} projects={[]} reviews={[]} flows={[]}
        loose={[]} onRunNow={async()=>{}} onOpenChat={()=>{}} openChannelId={null}/>
    </CardToolContext.Provider>);
    expect(html).toContain('1 chat · 1 need');
  });

  it('counts waiting tools and offers a route to the panel without an approval command', () => {
    const html = renderToStaticMarkup(<CardToolContext.Provider value={{tools:availableTools(board,tools),open:()=>{}}}>
      <NeedsYou pulses={new Map()} titles={new Map()} projects={[]} reviews={[]} flows={[]}
        onRunNow={async()=>{}} onJump={()=>{}} defaultOpen/>
      <Card card={view} measure={()=>{}} dragging={false} draggable dx={0} dy={0}/>
    </CardToolContext.Provider>);
    expect(html).toContain('Needs you (1)');
    expect(html).toContain('canvas-needs-title">Release room');
    expect(html).toContain('Inspect report');
    expect(html).not.toContain('All quiet');
  });
});
