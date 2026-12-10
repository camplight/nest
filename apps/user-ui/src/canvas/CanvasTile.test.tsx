import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import type {CanvasOverview} from '@nest/schemas';
import {CanvasRow, CanvasTile} from './CanvasesPage';

const overview: CanvasOverview = {
  id: 'c1', ownerId: 'ivo', name: 'Q3 planning', visibility: 'workspace', version: 3, createdAt: 0, updatedAt: 0, role: 'view',
  workspaceRole: 'view', source: 'workspace', openedAt: null,
  layout: {areas: [{x: 0, y: 0, w: 400, h: 300, tint: 'moss'}], cards: [{x: 30, y: 60, w: 280, h: 120}]},
  here: {humanIds: ['m', 'b'], count: 2},
};
const names = new Map([['ivo', 'ivo'], ['m', 'mate'], ['b', 'ben']]);
const noop = () => {};

describe('CanvasTile', () => {
  it('shows the name, owner, access badge, who is here and a mini-map', () => {
    const html = renderToStaticMarkup(<CanvasTile canvas={overview} names={names} viewerId="me" section="workspace" now={0} menu={false}
      onOpen={noop} onMenu={noop} actions={[]}/>);
    expect(html).toContain('Q3 planning');
    expect(html).toContain('ivo');
    expect(html).toContain('Workspace');
    expect(html).toContain('2 here now');
    expect(html).toContain('title="mate"');
    expect(html).toContain('viewBox="-60 -60 520 420"');
  });
  it('says You for the viewer\'s own canvas and leaves out the live chip when no one is here', () => {
    const html = renderToStaticMarkup(<CanvasTile canvas={{...overview, ownerId: 'me', role: 'owner', source: 'owner', here: {humanIds: [], count: 0}}}
      names={names} viewerId="me" section="yours" now={0} menu={false} onOpen={noop} onMenu={noop} actions={[]}/>);
    expect(html).toContain('You');
    expect(html).not.toContain('here now');
  });
});

describe('CanvasRow', () => {
  it('lists the name, owner, access and when it was opened', () => {
    const html = renderToStaticMarkup(<CanvasRow canvas={{...overview, openedAt: 0}} names={names} viewerId="me" now={3 * 3_600_000} onOpen={noop}/>);
    expect(html).toContain('Q3 planning');
    expect(html).toContain('ivo');
    expect(html).toContain('Workspace');
    expect(html).toContain('3h ago');
  });
});
