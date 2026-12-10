import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {WindowGrip} from './WindowGrip';

const noop=()=>{};
const handlers={onPointerDown:noop,onPointerMove:noop,onPointerUp:noop,onPointerCancel:noop,onLostPointerCapture:noop,onDoubleClick:noop};
const css=readFileSync(new URL('./canvas.css',import.meta.url),'utf8');
const rule=(selector:string)=>{
  const at=css.indexOf(`${selector} {`);
  return at<0?'':css.slice(at,css.indexOf('}',at));
};

describe('WindowGrip',()=>{
  it('is the corner mark titled Resize, hidden from assistive tech',()=>{
    const html=renderToStaticMarkup(<WindowGrip handlers={handlers}/>);
    expect(html).toBe('<span class="canvas-chat-grip" title="Resize" aria-hidden="true"></span>');
  });
  it('draws the grip like the area resize mark and shows it on hover or focus',()=>{
    const grip=rule('.canvas-chat-grip');
    expect(grip).toContain('cursor: nwse-resize');
    expect(grip).toContain('opacity: 0');
    expect(grip).toContain('touch-action: none');
    expect(css).toMatch(/\.canvas-chat:hover > \.canvas-chat-grip,\s*\.canvas-chat:focus-within > \.canvas-chat-grip \{\s*opacity: 1;/);
  });
  it('gives a resized window a fixed height instead of growing with its messages',()=>{
    const sized=rule('.canvas-chat[data-window="true"][data-sized="true"]');
    expect(sized).toContain('height: var(--win-h)');
    expect(sized).toContain('max-height: none');
    expect(sized).toContain('min-height: 0');
  });
});
