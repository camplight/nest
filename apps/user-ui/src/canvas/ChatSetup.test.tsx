import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ChatSetup,setupShows,type ChatSetupProps} from './ChatSetup';
import type {LinkView} from './flows-api';

const css=readFileSync(new URL('./canvas.css',import.meta.url),'utf8');
const rule=(selector:string)=>{const at=css.indexOf(selector+' {');expect(at,selector).toBeGreaterThan(-1);return css.slice(at,css.indexOf('}',at));};
const noop=()=>{};
const link=(over:Partial<LinkView>={}):LinkView=>({id:'l1',kind:'link',from:'c1',to:'c2',fromTitle:'Research',toTitle:'Blog post',on:true,...over} as LinkView);
const render=(over:Partial<ChatSetupProps>={})=>renderToStaticMarkup(<ChatSetup channelId="c1" loose={false} links={[]} viewer="me"
  agents={[{name:'Moss',modelId:'openrouter:anthropic/claude-sonnet-4.5'},{name:'Pip',mode:'WRAPPED'}]} onOpenAgent={noop} onOpenLink={noop} {...over}/>);

describe('the chat Setup line',()=>{
  it('names each agent with its model in the summary, as the mock\'s `name · model` chips',()=>{
    const summary=render().match(/<summary>.*<\/summary>/s)![0];
    expect(summary).toMatch(/class="sm-chip"[^>]*>.*Moss · claude-sonnet-4\.5/s);
    // An agent that runs in its own runtime has no model to show.
    expect(summary).toMatch(/Pip<\/span>/);
    expect(summary).not.toContain('Pip ·');
  });
  it('lists the agents in the body as buttons that open their card',()=>{
    const html=render();
    const row=html.match(/<div class="setup-row">.*?<\/div>/s)![0];
    expect(row).toContain('<span class="lbl">Setup</span>');
    expect(row).toMatch(/<button type="button" class="agchip" aria-haspopup="dialog" title="Moss: model, skills and where it runs"[^>]*>/);
    expect(row).toMatch(/Moss<em>claude-sonnet-4\.5<\/em>/);
    expect(row).toMatch(/Pip<\/button>/);
  });
  it('has no + Connect: the header\'s connect button does that',()=>{
    expect(render({links:[link()]})).not.toContain('+ Connect');
    expect(render()).not.toContain('class="add"');
  });
  it('shows the links row only when the chat has hand-offs, and never for a loose chat',()=>{
    expect(render()).not.toContain('links-row');
    const html=render({links:[link()]});
    expect(html).toMatch(/<div class="links-row"><span>Passes to<\/span><button[^>]*>→ Blog post<\/button><\/div>/);
    expect(render({links:[link()],loose:true})).not.toContain('links-row');
  });
  it('keeps the body in the mock\'s order: schedules, links, agents, then the apps slot',()=>{
    const html=render({links:[link()],schedules:<div className="sch-strip">every day</div>});
    const at=(text:string)=>html.indexOf(text);
    expect(at('sch-strip')).toBeLessThan(at('links-row'));
    expect(at('links-row')).toBeLessThan(at('setup-row'));
    expect(at('setup-row')).toBeLessThan(at('cfg-apps"'));
    // The apps chip sits last in the summary, before `Setup`.
    expect(at('cfg-apps-chip')).toBeLessThan(at('class="more"'));
  });
});

describe('when the Setup line shows',()=>{
  const base={channelId:'c1',loose:false,links:[] as LinkView[],agents:0,jobs:0};
  it('not for a chat with nothing in it: no agents, schedules or hand-offs',()=>{
    expect(setupShows(base)).toBe(false);
  });
  it('for a chat with agents (their cards), a schedule or webhook, or a hand-off',()=>{
    expect(setupShows({...base,agents:1})).toBe(true);
    expect(setupShows({...base,jobs:1})).toBe(true);
    expect(setupShows({...base,links:[link()]})).toBe(true);
  });
  it('not for a fork line or a loose chat\'s links alone',()=>{
    expect(setupShows({...base,links:[link({kind:'fork'} as Partial<LinkView>)]})).toBe(false);
    expect(setupShows({...base,loose:true,links:[link()]})).toBe(false);
  });
});

describe('the Setup line\'s styles',()=>{
  it('lays out the agents row like the mock\'s setup-row and agchip',()=>{
    expect(rule('.cfg-body > .setup-row')).toMatch(/padding: 8px 10px 0/);
    expect(rule('.cfg-body > .setup-row')).toMatch(/flex-wrap: wrap/);
    expect(rule('.setup-row .lbl')).toMatch(/min-width: 58px/);
    expect(rule('.setup-row .agchip')).toMatch(/border-radius: 999px/);
    expect(rule('.setup-row .agchip em')).toMatch(/font-style: normal/);
  });
  it('draws Apps here inside it as the mock\'s appbar, without its own box',()=>{
    const apps=rule('.cfg-apps > .apps-here');
    expect(apps).toMatch(/border: 0/);
    expect(apps).toMatch(/padding: 8px 10px 0/);
    expect(apps).toMatch(/margin: 0/);
    expect(apps).toMatch(/background: none/);
    expect(css).toMatch(/\.cfg-apps:empty,\s*\.cfg-apps-chip:empty \{\s*display: none/);
  });
});
