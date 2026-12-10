import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {contextPlace,popPlace,popScale,scaledInvitePlace} from './pop-follow';

const viewport={width:1440,height:900};
const size={width:380,height:300};
const anchor=(left:number,top:number,width=40,height=30)=>({left,top,right:left+width,bottom:top+height,width,height});

describe('a canvas popover follows its opener at its scale',()=>{
  it('at scale 1 sits dx left of and dy under the opener, as before',()=>{
    expect(popPlace({anchor:anchor(600,200),scale:1,size,viewport,dx:200,dy:8})).toEqual({left:400,top:238,scale:1});
  });
  it('scales its offsets with the opener, so it stays under the same spot',()=>{
    expect(popPlace({anchor:anchor(600,200,80,60),scale:2,size,viewport,dx:200,dy:8})).toEqual({left:200,top:276,scale:2});
    expect(popPlace({anchor:anchor(600,200,20,15),scale:.5,size,viewport,dx:200,dy:8})).toEqual({left:500,top:219,scale:.5});
  });
  it('stays inside the window by its drawn size: 16 px from the sides and bottom, 76 px from the top',()=>{
    expect(popPlace({anchor:anchor(1400,800),scale:1,size,viewport,dx:0,dy:8})).toEqual({left:1440-380-16,top:900-300-16,scale:1});
    expect(popPlace({anchor:anchor(1400,800),scale:2,size,viewport,dx:0,dy:8})).toEqual({left:1440-760-16,top:900-600-16,scale:2});
    expect(popPlace({anchor:anchor(0,0),scale:1,size,viewport,dx:200,dy:8})).toEqual({left:16,top:76,scale:1});
  });
  it('without an opener is centred near the top at scale 1',()=>{
    expect(popPlace({anchor:null,scale:2,size,viewport,dx:200,dy:8})).toEqual({left:530,top:76,scale:1});
  });
  it('treats a missing or broken scale as 1',()=>{
    expect(popPlace({anchor:anchor(600,200),scale:0,size,viewport,dx:200,dy:8}).scale).toBe(1);
    expect(popPlace({anchor:anchor(600,200),scale:Number.NaN,size,viewport,dx:200,dy:8}).scale).toBe(1);
  });
});

describe('on a phone (760 px wide or less) a popover stays at scale 1',()=>{
  it('ignores the pinch zoom of the opener, so the popover fits the screen and stays readable',()=>{
    const phone={width:390,height:844};
    expect(popPlace({anchor:anchor(100,300,60,45),scale:1.5,size:{width:358,height:300},viewport:phone,dx:170,dy:10}).scale).toBe(1);
    expect(popScale(.5,760)).toBe(1);
    expect(popScale(1.5,761)).toBe(1.5);
  });
});

describe('the invite step follows the chat it was dropped on',()=>{
  const box={left:0,top:60,width:1440,height:840};
  it('keeps the drop point at the same place on the target, scaling its 18 px right and 60 px up offsets',()=>{
    // The drop was at the target's centre; the target is now drawn twice as big at another place.
    expect(scaledInvitePlace({x:.5,y:.5},anchor(400,300,560,400),2,box,{width:340,height:200}))
      .toEqual({left:400+280+36,top:300+200-120-60,scale:2});
  });
  it('stays 16 px inside the canvas body by its drawn size',()=>{
    expect(scaledInvitePlace({x:1,y:1},anchor(1200,700,200,180),1,box,{width:340,height:200})).toEqual({left:1440-340-16,top:840-200-16,scale:1});
  });
});

describe('the context popover follows its opener at its scale',()=>{
  const size={width:360,height:400};
  it('sits 8 px under its opener at its left edge, both scaled',()=>{
    expect(contextPlace({anchor:anchor(300,100,40,20),scale:1,size,viewport})).toEqual({left:300,top:128,scale:1});
    expect(contextPlace({anchor:anchor(300,100,80,40),scale:.5,size,viewport})).toEqual({left:300,top:144,scale:.5});
  });
  it('flips above its opener when its drawn size has no room below, else hugs the bottom edge',()=>{
    expect(contextPlace({anchor:anchor(300,600,40,20),scale:1,size,viewport})).toEqual({left:300,top:600-8-400,scale:1});
    expect(contextPlace({anchor:anchor(300,300,40,20),scale:2,size,viewport})).toEqual({left:300,top:900-800-16,scale:2});
  });
  it('without an opener is centred 64 px down at scale 1',()=>{
    expect(contextPlace({anchor:null,scale:2,size,viewport})).toEqual({left:540,top:64,scale:1});
  });
});

describe('the popover CSS',()=>{
  const css=readFileSync(new URL('./canvas.css',import.meta.url),'utf8');
  it('draws a placed popover at its scale from its top-left corner, sized to fit the window at that scale',()=>{
    expect(css).toMatch(/\.canvas-flow-pop\.is-placed \{[^}]*transform: scale\(var\(--flow-pop-z, 1\)\);[^}]*transform-origin: top left;/);
    expect(css).toMatch(/max-height: calc\(\(100dvh - 100px\) \/ var\(--flow-pop-z, 1\)\)/);
    expect(css).toMatch(/\.canvas-flow-pop \{[^}]*width: min\(380px, calc\(\(100vw - 32px\) \/ var\(--flow-pop-z, 1\)\)\);/);
    expect(css).toMatch(/\.canvas-flow-pop\.canvas-invite \{[^}]*width: min\(340px, calc\(\(100% - 32px\) \/ var\(--flow-pop-z, 1\)\)\);/);
    expect(css).toMatch(/\.canvas-context\.is-placed \{[^}]*width: min\(360px, calc\(\(100vw - 32px\) \/ var\(--context-z, 1\)\)\);/);
    expect(css).toMatch(/\.canvas-context\.is-placed \{[^}]*transform: scale\(var\(--context-z, 1\)\);[^}]*transform-origin: top left;/);
  });
});
