import {readFileSync} from 'node:fs';
import {describe,expect,it,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {InvitePopover} from './InvitePopover';

const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
const html = renderToStaticMarkup(<InvitePopover target={{channelId: 'c1', agent: 'Pip', at: {x: 400, y: 300}}} title="Q4 plan"
  sees={["This chat's history", 'Billing context', 'Linked: Refunds']} onCancel={() => {}} onConfirm={() => {}}/>);
const logged = errors.mock.calls.map(call => String(call[0]));
errors.mockRestore();
const text = (markup: string) => markup.replace(/<[^>]+>/g, '|').split('|').map(s => s.trim()).filter(Boolean);

describe('InvitePopover', () => {
  it('heads with the agent and the chat it joins', () => {
    expect(html).toContain('class="iv-h"');
    expect(html).toMatch(/Invite Pip<small>to &quot;Q4 plan&quot;<\/small>/);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Invite Pip"');
  });
  it('asks for its job, with the three suggestions in order', () => {
    expect(html).toMatch(/class="iv-l"[^>]*>Its job here</);
    expect(html).toMatch(/<input[^>]*class="iv-in"[^>]*placeholder="What should Pip do here\?"/);
    const sugg = html.match(/<div class="iv-sugg">(.*?)<\/div>/)?.[1] ?? '';
    expect(text(sugg)).toEqual(["Review what&#x27;s here", 'Summarize where this stands', 'Take the next step']);
    expect(sugg.match(/<button type="button"/g)).toHaveLength(3);
  });
  it('lists what it will see as plain lines, with no checkboxes', () => {
    expect(html).toMatch(/class="iv-l"[^>]*>It will see</);
    const rows = [...html.matchAll(/<div class="iv-row">([^<]*)<\/div>/g)].map(m => m[1]);
    expect(rows).toEqual(['This chat&#x27;s history', 'Billing context', 'Linked: Refunds']);
    expect(html).not.toContain('type="checkbox"');
    expect(html.match(/<input/g)).toHaveLength(1);
    expect(html).not.toContain('It can use');
    expect(html).not.toContain('Runs on');
  });
  it('ends with Cancel and Invite Pip', () => {
    const foot = html.match(/<div class="iv-foot">(.*?)<\/div>/)?.[1] ?? '';
    expect(text(foot)).toEqual(['Cancel', 'Invite Pip']);
    expect(foot).toMatch(/class="btn pri"[^>]*>Invite Pip</);
  });
  it('renders on the server without a layout-effect warning', () => {
    expect(logged.filter(line => line.includes('useLayoutEffect'))).toEqual([]);
  });
  it('stays focusable while it waits to be placed (focus is ignored on hidden elements)', () => {
    const css = readFileSync(new URL('./canvas.css', import.meta.url), 'utf8');
    const unplaced = css.match(/\.canvas-flow-pop\.canvas-invite:not\(\.is-placed\)\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(unplaced).toContain('opacity: 0');
    expect(unplaced).toContain('pointer-events: none');
    expect(unplaced).not.toMatch(/visibility|display/);
  });
});
