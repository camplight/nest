import {describe,expect,it} from 'vitest';
import {wheelZoomFactor,wheelZooms} from './Surface';

const wheel=(over:Partial<{ctrlKey:boolean;metaKey:boolean;shiftKey:boolean;deltaX:number;deltaY:number}>)=>({ctrlKey:false,metaKey:false,shiftKey:false,deltaX:0,deltaY:0,...over});

describe('the canvas wheel',()=>{
  it('zooms on a plain up/down scroll, and on a pinch (Ctrl) or Cmd scroll',()=>{
    expect(wheelZooms(wheel({deltaY:100}))).toBe(true);
    expect(wheelZooms(wheel({deltaY:-100}))).toBe(true);
    expect(wheelZooms(wheel({ctrlKey:true,deltaY:4}))).toBe(true);
    expect(wheelZooms(wheel({metaKey:true,deltaY:4}))).toBe(true);
  });
  it('pans with Shift held, or when the scroll is mostly sideways',()=>{
    expect(wheelZooms(wheel({shiftKey:true,deltaY:100}))).toBe(false);
    expect(wheelZooms(wheel({deltaX:10,deltaY:3}))).toBe(false);
    expect(wheelZooms(wheel({deltaX:-137,deltaY:-61}))).toBe(false);
  });
  it('takes small zoom steps on a plain scroll and bigger ones with Ctrl or Cmd held',()=>{
    const plain=wheelZoomFactor(wheel({deltaY:-100}));
    const ctrl=wheelZoomFactor(wheel({ctrlKey:true,deltaY:-100}));
    expect(plain).toBeGreaterThan(1);
    expect(plain).toBeLessThan(1.1);
    expect(ctrl).toBeGreaterThan(1.25);
    expect(wheelZoomFactor(wheel({metaKey:true,deltaY:-100}))).toBe(ctrl);
    expect(wheelZoomFactor(wheel({deltaY:100}))).toBeCloseTo(1/plain);
    expect(wheelZoomFactor(wheel({deltaY:-3}),16)).toBe(wheelZoomFactor(wheel({deltaY:-48})));
  });
});
