import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {DRAWER_SIZE_KEY,drawerAtHome,drawerPlace,drawerSizeVars,drawerSpot,drawerSpotVars,readDrawerSize,resizedDrawer} from './drawer-size';

describe('the Loose chats drawer size',()=>{
  it('is 300 to 640 wide and 240 to 2000 tall, whole pixels, following the pointer',()=>{
    expect(resizedDrawer({w:370,h:500},{x:100,y:-40})).toEqual({w:470,h:460});
    expect(resizedDrawer({w:370,h:500},{x:-500,y:-500})).toEqual({w:300,h:240});
    expect(resizedDrawer({w:370,h:500},{x:900.4,y:5000})).toEqual({w:640,h:2000});
  });
  it('reads back a saved size, and anything broken as the default',()=>{
    expect(DRAWER_SIZE_KEY).toBe('nest.canvas.looseDrawer.size');
    expect(readDrawerSize(JSON.stringify({w:420,h:600}))).toEqual({w:420,h:600});
    expect(readDrawerSize(JSON.stringify({w:9000,h:10}))).toEqual({w:640,h:240});
    for(const raw of [null,'','nope','[]','{"w":"x","h":500}','{"w":400}'])expect(readDrawerSize(raw)).toBeNull();
  });
  it('follows the pointer at the canvas zoom, since the drawer is drawn at it',()=>{
    expect(resizedDrawer({w:370,h:500},{x:100,y:-40},2)).toEqual({w:420,h:480});
    expect(resizedDrawer({w:370,h:500},{x:50,y:50},.5)).toEqual({w:470,h:600});
  });
  it('hands the size to the CSS as variables',()=>{
    expect(drawerSizeVars({w:420,h:600})).toEqual({'--drawer-w':'420px','--drawer-h':'600px'});
    expect(drawerSizeVars(null)).toBeUndefined();
  });
  it('the CSS caps a sized drawer by the room it has and keeps phones at screen width with no grip',()=>{
    const css=readFileSync(new URL('./canvas.css',import.meta.url),'utf8');
    expect(css).toMatch(/\.canvas-drawer\[data-sized="true"\] \{[^}]*width: min\(var\(--drawer-w\), calc\(\(100% - 32px - var\(--canvas-rail-w\) - 10px\) \/ var\(--view-z, 1\)\)\);[^}]*height: min\(var\(--drawer-h\), calc\(\(100% - var\(--drawer-top, 76px\) - 146px\) \/ var\(--view-z, 1\)\)\);/);
    expect(css).toMatch(/\.canvas-drawer-grip \{[^}]*cursor: nwse-resize;/);
    expect(css).toMatch(/@media \(max-width: 760px\) \{[^@]*\.canvas-drawer-grip \{\s*display: none;/);
  });
});

describe('where the Loose chats drawer opens',()=>{
  // In the canvas body's coordinates: the canvas side is the whole body, the tool rail ends at 66.
  const room={left:0,top:0,right:1600},minLeft=76;
  it('just under its Loose chats button, at the button\'s left edge',()=>{
    expect(drawerPlace({button:{left:760,bottom:-12},room,width:370,minLeft})).toEqual({left:760,top:8});
    expect(drawerPlace({button:{left:760,bottom:30},room,width:370,minLeft})).toEqual({left:760,top:38});
  });
  it('kept 16 px inside the canvas side, so a wide drawer or a button far right never runs off it',()=>{
    expect(drawerPlace({button:{left:1400,bottom:-12},room,width:370,minLeft})).toEqual({left:1600-370-16,top:8});
    // Beside a split-screen chat the canvas side is narrower than the body.
    expect(drawerPlace({button:{left:900,bottom:-12},room:{left:0,top:0,right:700},width:370,minLeft})).toEqual({left:700-370-16,top:8});
  });
  it('never over the tool rail; with no room either side the rail wins',()=>{
    expect(drawerPlace({button:{left:20,bottom:-12},room,width:370,minLeft})).toEqual({left:76,top:8});
    expect(drawerPlace({button:{left:300,bottom:-12},room:{left:0,top:0,right:400},width:370,minLeft})).toEqual({left:76,top:8});
  });
});

describe('the drawer on the canvas',()=>{
  // The view in the canvas body's px: the canvas origin at (100, -40), zoom 0.5.
  const view={x:100,y:-40,zoom:.5};
  it('turns the place under its button into a canvas spot, so it opens there and then pans and zooms with the canvas',()=>{
    expect(drawerSpot({left:760,top:8},view)).toEqual({x:1320,y:96});
    expect(drawerSpot({left:760,top:8},{x:0,y:0,zoom:1})).toEqual({x:760,y:8});
  });
  it('is home while it is drawn within a pixel of the place under its button',()=>{
    expect(drawerAtHome({x:1320,y:96},{left:760,top:8},view)).toBe(true);
    expect(drawerAtHome({x:1321,y:96},{left:760,top:8},view)).toBe(true);
    // Dragged 20 canvas units (10 px at this zoom), or the canvas panned.
    expect(drawerAtHome({x:1340,y:96},{left:760,top:8},view)).toBe(false);
    expect(drawerAtHome({x:1320,y:96},{left:760,top:8},{...view,x:160})).toBe(false);
  });
  it('hands its spot and the top it opened at to the CSS',()=>{
    expect(drawerSpotVars({x:1320.4,y:96},8)).toEqual({'--drawer-x':'1320.4px','--drawer-y':'96px','--drawer-top':'8px'});
    expect(drawerSpotVars(null,8)).toEqual({'--drawer-top':'8px'});
    expect(drawerSpotVars(null,null)).toBeUndefined();
  });
  it('the CSS draws a placed drawer at its spot and the canvas zoom, its height cap divided by the zoom',()=>{
    const css=readFileSync(new URL('./canvas.css',import.meta.url),'utf8');
    expect(css).toMatch(/\.canvas-drawer\.is-placed \{[^}]*transform: translate\(calc\(var\(--view-x, 0px\) \+ var\(--drawer-x\) \* var\(--view-z, 1\)\), calc\(var\(--view-y, 0px\) \+ var\(--drawer-y\) \* var\(--view-z, 1\)\)\) scale\(var\(--view-z, 1\)\);[^}]*transform-origin: 0 0;[^}]*max-height: calc\(\(100% - var\(--drawer-top, 76px\) - 146px\) \/ var\(--view-z, 1\)\);/);
    expect(css).toMatch(/\.canvas-drawer\.is-placed \.canvas-drawer-head \{[^}]*cursor: grab;[^}]*touch-action: none;/);
  });
});
