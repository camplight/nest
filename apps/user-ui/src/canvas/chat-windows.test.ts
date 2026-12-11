import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {MAX_WINDOWS,WINDOW_MAX_HEIGHT,WINDOW_MAX_WIDTH,WINDOW_MIN_HEIGHT,bringToFront,clampWindowSize,closeWindow,moveWindow,openWindow,placeWindow,pruneWindows,readWindows,resizeArmed,resizeWindow,resizedSize,viewToShow,windowRect,windowVars,windowWidth,writeWindows,type ChatWindow} from './chat-windows';
import {drawnScale,transformScale} from './useWindowDrag';

const bounds={left:0,top:0,right:1600,bottom:900};
const one={x:0,y:0,zoom:1};
const win=(channelId:string,x=0,y=0):ChatWindow=>({channelId,x,y});
const ids=(list:readonly ChatWindow[])=>list.map(w=>w.channelId);

describe('chat window list',()=>{
  it('openWindow adds at the front',()=>{
    expect(openWindow([],'a',{x:10,y:20},null)).toEqual([win('a',10,20)]);
  });
  it('openWindow on an open chat brings it to the front without moving it',()=>{
    expect(openWindow([win('b',0,0),win('a',5,5)],'a',{x:99,y:99},null)).toEqual([win('a',5,5),win('b',0,0)]);
  });
  it('openWindow caps at 4 by closing the back-most non-active window',()=>{
    const list=[win('d'),win('c'),win('b'),win('a')];
    expect(ids(openWindow(list,'e',{x:0,y:0},'a'))).toEqual(['e','d','c','a']);
    expect(ids(list)).toEqual(['d','c','b','a']);
    expect(MAX_WINDOWS).toBe(4);
  });
  it('closeWindow returns the next front window',()=>{
    expect(closeWindow([win('a'),win('b'),win('c')],'a')).toEqual({list:[win('b'),win('c')],next:'b'});
    expect(closeWindow([win('a')],'a')).toEqual({list:[],next:null});
  });
  it('bringToFront moves the window to index 0 and keeps the others\' order',()=>{
    expect(ids(bringToFront([win('a'),win('b'),win('c'),win('d')],'c'))).toEqual(['c','a','b','d']);
  });
  it('moveWindow keeps any canvas spot, like a card (pan brings it back)',()=>{
    expect(moveWindow([win('a'),win('b',1,1)],'a',{x:-50,y:2000})).toEqual([win('a',-50,2000),win('b',1,1)]);
  });
  it('windowWidth is 440 wide, 360 in a 360 stage and never below 320',()=>{
    expect(windowWidth(bounds)).toBe(440);
    expect(windowWidth({left:0,top:0,right:360,bottom:900})).toBe(360);
    expect(windowWidth({left:0,top:0,right:200,bottom:900})).toBe(320);
  });
  it('placeWindow goes right of a card, left when the right would leave the stage, at any view',()=>{
    expect(placeWindow({x:100,y:50,w:280},null,one,bounds)).toEqual({x:100+280+16,y:50});
    expect(placeWindow({x:1200,y:50,w:280},null,one,bounds)).toEqual({x:1200-16-440,y:50});
    // Zoomed out to 0.5 and panned: the same card has room on its right on screen (1200*0.5+100+(280+16+440)*0.5 < 1600).
    expect(placeWindow({x:1200,y:50,w:280},null,{x:100,y:0,zoom:0.5},bounds)).toEqual({x:1200+280+16,y:50});
  });
  it('placeWindow cascades 32 screen px from an on-screen front window, else opens at the room\'s top-left',()=>{
    expect(placeWindow(null,win('f',200,100),one,bounds)).toEqual({x:232,y:132});
    expect(placeWindow(null,win('f',200,100),{x:0,y:0,zoom:0.5},bounds)).toEqual({x:264,y:164});
    const room={left:16,top:16,right:1584,bottom:884};
    expect(placeWindow(null,null,one,room)).toEqual({x:32,y:32});
    // The front window is panned off screen: the new one opens at the top-left of what is on screen, in canvas units.
    expect(placeWindow(null,win('f',5000,100),{x:-100,y:-40,zoom:0.5},room)).toEqual({x:264,y:144});
  });
  it('viewToShow leaves a readable, fully shown window alone',()=>{
    expect(viewToShow([windowRect({x:400,y:40},bounds)],one,bounds)).toBeNull();
  });
  it('viewToShow zooms in to a window opened while zoomed out, centring it with its card at zoom 1 at most',()=>{
    const rects=[{x:0,y:0,w:280,h:120},windowRect({x:296,y:0},bounds)];
    // A room narrower than card and window: as large as fits.
    expect(viewToShow(rects,{x:0,y:0,zoom:0.3},{left:0,top:0,right:600,bottom:900})!.zoom).toBe(600/736);
    expect(viewToShow(rects,{x:0,y:0,zoom:0.3},{left:0,top:0,right:1600,bottom:1000})).toEqual({zoom:1,x:(1600-736)/2,y:(1000-720)/2});
  });
  it('viewToShow brings a window that is off screen into view',()=>{
    const view=viewToShow([windowRect({x:3000,y:0},bounds)],one,{left:0,top:0,right:1600,bottom:1000})!;
    expect(view).toEqual({zoom:1,x:(1600-440)/2-3000,y:(1000-720)/2});
  });
  it('windowVars positions the window in whole pixels and sizes it from the bounds',()=>{
    expect(windowVars(win('a',100.4,50.6),bounds)).toEqual({'--win-x':'100px','--win-y':'51px','--win-w':'440px','--win-max-h':'720px'});
    expect(windowVars(win('a'),{left:0,top:0,right:360,bottom:400})).toEqual({'--win-x':'0px','--win-y':'0px','--win-w':'360px','--win-max-h':'400px'});
    expect(windowVars(win('a'),{left:0,top:300,right:360,bottom:200})['--win-max-h']).toBe('0px');
  });
  it('pruneWindows drops ids not allowed and keeps order',()=>{
    expect(ids(pruneWindows([win('a'),win('b'),win('c')],new Set(['c','a'])))).toEqual(['a','c']);
  });
});

describe('chat window persistence',()=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  const install=(store:unknown)=>Object.defineProperty(globalThis,'sessionStorage',{value:store,configurable:true,writable:true});
  const memory=()=>{const m=new Map<string,string>();return {getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v);},m};};
  beforeEach(()=>install(memory()));
  afterEach(()=>{if(original)Object.defineProperty(globalThis,'sessionStorage',original);else delete (globalThis as {sessionStorage?:unknown}).sessionStorage;});

  it('round-trips per canvas',()=>{
    const list=[win('a',1,2),win('b',3,4)];
    writeWindows('cv1',list);
    expect(readWindows('cv2')).toEqual([]);
    expect(readWindows('cv1')).toEqual(list);
  });
  it('treats malformed JSON as empty',()=>{
    const store=memory();install(store);
    store.setItem('nest-canvas-chat-windows:cv1','{nope');
    expect(readWindows('cv1')).toEqual([]);
  });
  it('survives a storage that throws',()=>{
    const boom=()=>{throw new Error('denied');};
    install({getItem:boom,setItem:boom});
    expect(readWindows('cv1')).toEqual([]);
    expect(()=>writeWindows('cv1',[win('a')])).not.toThrow();
  });
  it('never returns more than MAX_WINDOWS or duplicate ids, and drops bad entries',()=>{
    const store=memory();install(store);
    store.setItem('nest-canvas-chat-windows:cv1',JSON.stringify([win('a'),win('a',9,9),win('b'),{channelId:3},null,win('c'),win('d'),win('e')]));
    expect(ids(readWindows('cv1'))).toEqual(['a','b','c','d']);
  });
});

describe('transformScale',()=>{
  it('reads the x-axis scale of a computed transform, else 1',()=>{
    expect(transformScale('none')).toBe(1);
    expect(transformScale('matrix(0.5, 0, 0, 0.5, 120, -40)')).toBe(0.5);
    expect(transformScale('matrix3d(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)')).toBe(2);
    expect(transformScale('matrix(0, 1, -1, 0, 0, 0)')).toBe(1); // a quarter turn keeps the size
    expect(transformScale('')).toBe(1);
    expect(transformScale('matrix(0, 0, 0, 0, 0, 0)')).toBe(1);
  });
});

describe('drawnScale',()=>{
  type Node={transform:string;parentElement:Node|null;offsetWidth:number;getBoundingClientRect():{width:number}};
  const chain=(...transforms:string[])=>transforms.reduceRight<Node|null>((parent,transform)=>({transform,parentElement:parent,offsetWidth:65,getBoundingClientRect:()=>({width:64.5625})}),null)!;
  const withStyles=(run:()=>void)=>{
    const previous=globalThis.getComputedStyle;
    globalThis.getComputedStyle=((node:Node)=>({transform:node.transform})) as unknown as typeof getComputedStyle;
    try{run();}finally{globalThis.getComputedStyle=previous;}
  };
  it('multiplies the transforms of the element and its ancestors',()=>withStyles(()=>{
    expect(drawnScale(chain('none','matrix(0.5, 0, 0, 0.5, 10, 20)','none') as unknown as Element)).toBe(0.5);
    expect(drawnScale(chain('matrix(2, 0, 0, 2, 0, 0)','matrix(0.25, 0, 0, 0.25, 0, 0)') as unknown as Element)).toBe(0.5);
  }));
  it('is exactly 1 for a fractional-width element on an unscaled canvas, where width over offsetWidth is 0.9933',()=>withStyles(()=>{
    expect(drawnScale(chain('none','none') as unknown as Element)).toBe(1);
  }));
  it('is 1 without an element',()=>{
    expect(drawnScale(null)).toBe(1);
  });
});

describe('chat window size',()=>{
  it('clampWindowSize rounds and clamps to 320–900 by 360–1200',()=>{
    expect(clampWindowSize({w:100,h:5000})).toEqual({w:320,h:1200});
    expect(clampWindowSize({w:1000.4,h:200})).toEqual({w:900,h:360});
    expect(clampWindowSize({w:500.6,h:700.2})).toEqual({w:501,h:700});
    expect([WINDOW_MAX_WIDTH,WINDOW_MIN_HEIGHT,WINDOW_MAX_HEIGHT]).toEqual([900,360,1200]);
  });
  it('resizedSize follows the pointer at the drawn scale',()=>{
    expect(resizedSize({w:440,h:500},{x:50,y:100},0.5)).toEqual({w:540,h:700});
    expect(resizedSize({w:440,h:500},{x:50,y:100},2)).toEqual({w:465,h:550});
    expect(resizedSize({w:440,h:500},{x:50,y:100},0)).toEqual({w:490,h:600});
    expect(resizedSize({w:440,h:500},{x:-1000,y:-1000},1)).toEqual({w:320,h:360});
  });
  it('resizeWindow sets a clamped size, and null returns to the default size',()=>{
    const sized=resizeWindow([win('a'),win('b',5,5)],'a',{w:2000,h:400});
    expect(sized).toEqual([{channelId:'a',x:0,y:0,w:900,h:400},win('b',5,5)]);
    const reset=resizeWindow(sized,'a',null);
    expect(reset).toEqual([win('a'),win('b',5,5)]);
    expect(Object.keys(reset[0])).toEqual(['channelId','x','y']);
  });
  it('moveWindow keeps a size',()=>{
    expect(moveWindow([{channelId:'a',x:0,y:0,w:600,h:700}],'a',{x:9,y:8})).toEqual([{channelId:'a',x:9,y:8,w:600,h:700}]);
  });
  it('windowVars gives a sized window its own width and height',()=>{
    const vars=windowVars({channelId:'a',x:1,y:2,w:600,h:700},bounds);
    expect(vars['--win-w']).toBe('600px');
    expect(vars['--win-h']).toBe('700px');
    expect(windowVars(win('a',1,2),bounds)).not.toHaveProperty('--win-h');
    expect(windowVars(win('a',1,2),bounds)['--win-w']).toBe('440px');
  });
  it('windowRect, the box a reveal must show, is never larger than a default window, so a resize never pans or zooms the canvas more',()=>{
    expect(windowRect({x:0,y:0,w:400,h:500},bounds)).toEqual({x:0,y:0,w:400,h:500});
    expect(windowRect({x:0,y:0,w:900,h:1200},bounds)).toEqual({x:0,y:0,w:440,h:720});
    expect(windowRect({x:0,y:0},bounds)).toEqual({x:0,y:0,w:440,h:720});
  });
  it('resizeArmed needs 3 screen px of movement, so a click or its jitter is not a resize',()=>{
    expect(resizeArmed({x:0,y:0})).toBe(false);
    expect(resizeArmed({x:2,y:-2})).toBe(false);
    expect(resizeArmed({x:3,y:0})).toBe(true);
    expect(resizeArmed({x:0,y:-4})).toBe(true);
  });
  describe('persistence',()=>{
    const original=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
    const m=new Map<string,string>();
    beforeEach(()=>{m.clear();Object.defineProperty(globalThis,'sessionStorage',{value:{getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v);}},configurable:true,writable:true});});
    afterEach(()=>{if(original)Object.defineProperty(globalThis,'sessionStorage',original);else delete (globalThis as {sessionStorage?:unknown}).sessionStorage;});
    it('readWindows keeps a size only when both sides are numbers, clamped',()=>{
      m.set('nest-canvas-chat-windows:cv1',JSON.stringify([{channelId:'a',x:0,y:0,w:5000,h:100},{channelId:'b',x:0,y:0,w:'x',h:500},{channelId:'c',x:0,y:0,w:500},{channelId:'d',x:0,y:0,w:500,h:-1}]));
      expect(readWindows('cv1')).toEqual([{channelId:'a',x:0,y:0,w:900,h:360},win('b'),win('c'),{channelId:'d',x:0,y:0,w:500,h:360}]);
    });
    it('round-trips a sized window',()=>{
      writeWindows('cv1',[{channelId:'a',x:1,y:2,w:600,h:700}]);
      expect(readWindows('cv1')).toEqual([{channelId:'a',x:1,y:2,w:600,h:700}]);
    });
  });
});
