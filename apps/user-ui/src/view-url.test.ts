import {describe, expect, it} from 'vitest';
import {readView} from './view-url';

const at = (path: string) => new URL(path, 'https://nest.example');

describe('readView', () => {
  it('projects without project rewrites to chats', () => {
    const {view, rewrite} = readView(at('/?view=projects&message=m1'));
    expect(view).toBe('chats');
    expect(rewrite?.searchParams.get('view')).toBe('chats');
    expect(rewrite?.searchParams.get('message')).toBe('m1');
    expect(rewrite?.pathname).toBe('/');
  });
  it('projects with project stays', () => {
    expect(readView(at('/?view=projects&project=p1&tab=files'))).toEqual({view: 'projects', rewrite: null});
  });
  it('projects tab new stays', () => {
    expect(readView(at('/?view=projects&tab=new'))).toEqual({view: 'projects', rewrite: null});
    // The New project form's own URL.
    expect(readView(at('/?view=projects&create=project'))).toEqual({view: 'projects', rewrite: null});
  });
  it('channel is workspace', () => {
    expect(readView(at('/?channel=c1')).view).toBe('workspace');
    expect(readView(at('/?view=projects&channel=c1')).view).toBe('workspace');
  });
  it('chats is canonical', () => {
    expect(readView(at('/?view=chats'))).toEqual({view: 'chats', rewrite: null});
  });
  it('keeps the other views and the onboarding entry', () => {
    for (const view of ['agents', 'community', 'canvas', 'canvases', 'dashboard'] as const) expect(readView(at(`/?view=${view}`)).view).toBe(view);
    expect(readView(at('/')).view).toBe('dashboard');
    expect(readView(at('/onboarding')).view).toBe('agents');
    expect(readView(at('/?view=onboarding')).view).toBe('agents');
    expect(readView(at('/onboarding?view=chats')).view).toBe('chats');
  });
});
