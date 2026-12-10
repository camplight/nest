import {describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {renderToStaticMarkup} from 'react-dom/server';
import {AgentTray,type AgentTrayProps} from './AgentTray';
import type {Agent} from '../types';

const agent=(name:string,extra:Partial<Agent>={})=>({name,description:'',...extra}) as Agent;
const noop=()=>{};
const render=(over:Partial<AgentTrayProps>={})=>renderToStaticMarkup(<AgentTray suggested={[]} pinned={[]} pins={[]} pinsReady onTogglePin={noop}
  agents={[agent('Atlas',{visibility:'PUBLIC'}),agent('Mine',{visibility:'PRIVATE',ownerHumanId:'me'}),agent('Theirs',{visibility:'PRIVATE',ownerHumanId:'other'})]}
  humanId="me" owners={new Map([['me','me'],['other','other']])} busy={new Map()} cards={[]} areas={[]} open onOpenChange={noop} onOpenAgent={noop} {...over}/>);

describe('AgentTray picker edit links',()=>{
  it('each agent the person can edit links to its settings; the link never starts an agent drag',()=>{
    const html=render();
    expect(html).toContain('<a class="canvas-picker-edit" href="/?view=agents&amp;agent=Atlas&amp;tab=settings" draggable="false" aria-label="Edit Atlas" title="Edit agent">');
    expect(html).toContain('aria-label="Edit Mine"');
    expect(html).not.toContain('aria-label="Edit Theirs"');
  });
  it('shows no edit links without a way to open the agent',()=>{
    expect(render({onOpenAgent:undefined})).not.toContain('canvas-picker-edit');
  });
});

describe('AgentTray face tooltips',()=>{
  it('leaves out the slow browser title: the tray draws its own tooltip on hover',()=>{
    const html=render({open:false,pinned:[agent('Atlas',{description:'Writes recaps'})]});
    expect(html).toMatch(/class="canvas-tray-face"[^>]*aria-label="Atlas"/);
    expect(html).not.toMatch(/class="canvas-tray-face"[^>]*title=/);
  });
  it('draws the tooltip above the tray, outside its scrolling strip, at once',()=>{
    const css=readFileSync(new URL('./canvas.css',import.meta.url),'utf8');
    expect(css).toMatch(/\.canvas-tray-tip \{[^}]*position: absolute;[^}]*bottom: calc\(100% \+ 8px\);[^}]*pointer-events: none;/);
  });
});
