import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {HuddleHold} from './HuddleHold';

const css=readFileSync(new URL('./canvas.css',import.meta.url),'utf8');
const rule=(selector:string)=>{
  const at=css.indexOf(`${selector} {`);
  return at<0?'':css.slice(at,css.indexOf('}',at));
};

describe('HuddleHold',()=>{
  it('is a headphones icon the size of the Huddle button, hidden from assistive tech and never a control',()=>{
    const html=renderToStaticMarkup(<HuddleHold/>);
    expect(html).toMatch(/^<span class="canvas-chat-icon canvas-chat-hold" aria-hidden="true"><svg/);
    expect(html).not.toContain('<button');
  });
  it('holds the Huddle spot only until the header slot has the Huddle button (the thread\'s Filter can be there first), so the icons beside it never shift',()=>{
    expect(rule('.canvas-chat-hold')).toContain('display: none');
    expect(css).toMatch(/\.canvas-chat-slot:not\(:has\(\.huddle-launch\)\) \+ \.canvas-chat-hold \{\s*display: inline-grid;/);
  });
  it('centres the real Huddle icon like the hold: its hidden label is a flex item beside it, not a grid row above it',()=>{
    const launch=css.match(/Huddle keeps its name[^]*?\.canvas-chat-actions \.huddle-launch \{([^}]*)\}/)?.[1]??'';
    expect(launch).toContain('font-size: 0');
    expect(launch).toContain('display: inline-flex');
    expect(launch).toContain('align-items: center');
    expect(launch).toContain('justify-content: center');
  });
});
