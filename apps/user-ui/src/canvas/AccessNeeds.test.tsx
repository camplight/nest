import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import type {CanvasAccessRequest} from '@nest/schemas';
import {AccessNeedRow,RequestsAside} from './AccessNeeds';
import {needsYouItems} from './needs';

const noop = () => {};
const request = (over: Partial<CanvasAccessRequest> = {}): CanvasAccessRequest => ({id: 'r1', canvasId: 'cv1', canvasName: 'Forum Business', humanId: 'hb', requestedBy: 'hb', role: 'edit',
  note: 'on ops', channelId: 'c9', status: 'pending', createdAt: 700, decidedAt: null, decidedBy: null, seenAt: null, ...over});
const names = new Map([['hb', 'blagoi'], ['ha', 'admin']]);
const items = (incoming: CanvasAccessRequest[], mine: CanvasAccessRequest[] = []) =>
  needsYouItems({pulses: new Map(), titles: new Map([['c9', 'Payments']]), reviews: [], projects: [], flows: [], access: {incoming, mine}, names});

describe('AccessNeedRow', () => {
  it('lets the owner let them edit, let them view or decline', () => {
    const html = renderToStaticMarkup(<AccessNeedRow item={items([request()])[0]} now={1000} onDecide={async () => {}} onOutcome={noop}/>);
    expect(html).toContain('blagoi asks to edit Forum Business');
    expect(html).toContain('In Payments · “on ops”');
    for (const label of ['Let them edit', 'Let them view', 'Decline']) expect(html).toContain(`>${label}</button>`);
  });
  it('shows the requester the outcome as one button that opens the canvas', () => {
    const outcome = items([], [request({status: 'approved', role: 'view', decidedAt: 900, decidedBy: 'ha'})])[0];
    const html = renderToStaticMarkup(<AccessNeedRow item={outcome} now={1000} onDecide={async () => {}} onOutcome={noop}/>);
    expect(html).toContain('admin let you view Forum Business');
    expect(html).toContain('Open the canvas');
    expect(html).not.toContain('Let them edit');
  });
});

describe('RequestsAside', () => {
  it('says how many requests wait and who asked for which canvas, with Review', () => {
    const html = renderToStaticMarkup(<RequestsAside incoming={[request()]} names={names} onReview={noop}/>);
    expect(html).toContain('<b>1 request</b> waiting on you: blagoi asked to open <b>Forum Business</b>.');
    expect(html).toContain('>Review</button>');
    const two = renderToStaticMarkup(<RequestsAside incoming={[request(), request({id: 'r2', humanId: 'ha', canvasName: 'Retro'})]} names={names} onReview={noop}/>);
    expect(two).toContain('<b>2 requests</b> waiting on you: blagoi asked to open <b>Forum Business</b>, and 1 more.');
    expect(renderToStaticMarkup(<RequestsAside incoming={[]} names={names} onReview={noop}/>)).toBe('');
  });
});
