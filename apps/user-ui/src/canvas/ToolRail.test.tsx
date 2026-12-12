import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ToolRail,keysOnCanvas,railKey} from './ToolRail';

const css=readFileSync(new URL('./canvas.css',import.meta.url),'utf8');
const rule=(selector:string)=>{const at=css.indexOf(selector+' {');expect(at,selector).toBeGreaterThan(-1);return css.slice(at,css.indexOf('}',at));};
const noop=()=>{};

describe('the canvas tool rail',()=>{
  it('is a vertical toolbar of icon buttons named with their keys, and a tip for each',()=>{
    const html=renderToStaticMarkup(<ToolRail tool="select" canEdit onArea={noop} onNewChat={noop}/>);
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('aria-label="Canvas tools"');
    expect(html).toContain('aria-orientation="vertical"');
    expect(html).toMatch(/aria-label="New chat"[^>]*aria-keyshortcuts="C"/);
    expect(html).toMatch(/aria-label="Draw area"[^>]*aria-keyshortcuts="A"/);
    expect(html).toContain('aria-pressed="false"');
    expect(html.indexOf('New chat')).toBeLessThan(html.indexOf('Draw area'));
    expect(html.match(/class="canvas-rail-tip"/g)).toHaveLength(2);
    expect(html).toContain('<kbd>C</kbd>');
    expect(html).toContain('<kbd>A</kbd>');
    expect(html).not.toContain('title=');
    expect(html.match(/<svg/g)).toHaveLength(2);
  });
  it('shows New chat busy while a chat is starting: a spinner for its icon, still focusable and named',()=>{
    const html=renderToStaticMarkup(<ToolRail tool="select" canEdit newChatBusy onArea={noop} onNewChat={noop}/>);
    expect(html).toMatch(/aria-label="New chat"[^>]*aria-busy="true"/);
    expect(html).not.toMatch(/aria-label="New chat"[^>]*disabled/);
    expect(html).toContain('class="canvas-rail-spinner"');
    expect(html.match(/<svg/g)).toHaveLength(1);
    expect(renderToStaticMarkup(<ToolRail tool="select" canEdit onArea={noop} onNewChat={noop}/>)).not.toContain('aria-busy');
  });
  it('lights Draw area while armed, and a view-only member gets it disabled with the reason',()=>{
    expect(renderToStaticMarkup(<ToolRail tool="area" canEdit onArea={noop} onNewChat={noop}/>)).toContain('aria-pressed="true"');
    const view=renderToStaticMarkup(<ToolRail tool="select" canEdit={false} onArea={noop}/>);
    expect(view).toMatch(/aria-label="Draw area"[^>]*disabled=""/);
    expect(view).toContain('You can view this canvas but not change it.');
    expect(view).not.toContain('New chat');
  });
  it('sits on the left edge, centred, with tips to its right shown on hover or keyboard focus',()=>{
    expect(rule('.canvas-rail')).toMatch(/left: 16px/);
    expect(rule('.canvas-rail')).toMatch(/top: 50%/);
    expect(rule('.canvas-rail')).toMatch(/flex-direction: column/);
    expect(rule('.canvas-rail-tip')).toMatch(/left: calc\(100% \+ 10px\)/);
    expect(rule('.canvas-rail-tip')).toMatch(/opacity: 0/);
    expect(css).toMatch(/\.canvas-rail button:hover > \.canvas-rail-tip,\s*\.canvas-rail button:focus-visible > \.canvas-rail-tip \{\s*opacity: 1/);
  });
  it('keeps the Loose chats drawer right of the rail until it is placed under its button',()=>{
    expect(rule('.canvas-drawer')).toMatch(/left: calc\(16px \+ var\(--canvas-rail-w\) \+ 10px\)/);
    expect(rule('.canvas-drawer')).toMatch(/top: var\(--drawer-top, 76px\)/);
    expect(css).toMatch(/--canvas-rail-w: 50px/);
  });
});

describe('the rail keys',()=>{
  const key=(over:Partial<Parameters<typeof railKey>[0]>={})=>railKey({key:'c',code:'KeyC',handled:false,dialogOpen:false,ctrlKey:false,metaKey:false,altKey:false,repeat:false,editable:false,onControl:false,onCanvas:true,...over});
  it('C starts a chat and A draws an area, in either case',()=>{
    expect(key()).toBe('chat');
    expect(key({key:'C'})).toBe('chat');
    expect(key({key:'a'})).toBe('area');
    expect(key({key:'A'})).toBe('area');
    expect(key({key:'b'})).toBeNull();
  });
  it('does nothing while typing, on a focused button or link, with a modifier, on repeat or away from the canvas',()=>{
    expect(key({editable:true})).toBeNull();
    expect(key({onControl:true})).toBeNull();
    expect(key({ctrlKey:true})).toBeNull();
    expect(key({metaKey:true})).toBeNull();
    expect(key({altKey:true})).toBeNull();
    expect(key({repeat:true})).toBeNull();
    expect(key({onCanvas:false})).toBeNull();
  });
  it('does nothing when something else already handled the key or a dialog is open',()=>{
    expect(key({handled:true})).toBeNull();
    expect(key({dialogOpen:true})).toBeNull();
  });
  it('uses the key\'s place on a layout without Latin letters (Bulgarian, Russian, Greek)',()=>{
    expect(key({key:'ц',code:'KeyC'})).toBe('chat');
    expect(key({key:'а',code:'KeyA'})).toBe('area');
    // A Latin layout keeps the letter, wherever it sits (AZERTY's A is on KeyQ).
    expect(key({key:'a',code:'KeyQ'})).toBe('area');
    expect(key({key:'q',code:'KeyA'})).toBeNull();
  });
});

describe('when the rail keys count as aimed at the canvas',()=>{
  const at=(over:Partial<Parameters<typeof keysOnCanvas>[0]>={})=>keysOnCanvas({focusInSurface:false,focusIsBody:true,focusVisible:false,pointerOver:true,...over});
  it('with the pointer over the bare canvas and focus on it or nowhere',()=>{
    expect(at()).toBe(true);
    expect(at({focusInSurface:true,focusIsBody:false})).toBe(true);
  });
  it('not after a click on the canvas once the pointer moved onto a chat window, the drawer or a popover',()=>{
    expect(at({focusInSurface:true,focusIsBody:false,pointerOver:false})).toBe(false);
  });
  it('with keyboard focus on the canvas, wherever the pointer is',()=>{
    expect(at({focusInSurface:true,focusIsBody:false,focusVisible:true,pointerOver:false})).toBe(true);
  });
  it('not while focus is somewhere else, such as a chat window',()=>{
    expect(at({focusIsBody:false})).toBe(false);
  });
});
