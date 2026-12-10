import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Canvas} from '@nest/schemas';
import {CanvasSwitcher} from './CanvasSwitcher';

const canvas = (over: Partial<Canvas>): Canvas => ({
  id: 'c', ownerId: 'o', name: 'Board', visibility: 'private', version: 1, createdAt: 0, updatedAt: 0, role: 'owner',
  workspaceRole: null, source: 'owner', openedAt: null, ...over,
});
const noop = async () => {};
const menu = (canvases: Canvas[], current: Canvas | null = null) => renderToStaticMarkup(<CanvasSwitcher canvases={canvases} current={current} open
  onOpenChange={() => {}} onSelect={() => {}} onAll={() => {}} onCreate={noop} onRename={noop} onDelete={noop}/>);

describe('CanvasSwitcher', () => {
  it('offers the Canvases page', () => {
    expect(menu([])).toContain('All canvases');
  });
  it('lists workspace canvases only once the person has opened them, or while one is open', () => {
    const unopened = canvas({id: 'w1', name: 'Unopened plan', role: 'view', source: 'workspace', visibility: 'workspace'});
    const opened = canvas({id: 'w2', name: 'Opened plan', role: 'view', source: 'workspace', visibility: 'workspace', openedAt: 5});
    const member = canvas({id: 'm', name: 'Member board', role: 'edit', source: 'member', visibility: 'shared'});
    const html = menu([unopened, opened, member]);
    expect(html).not.toContain('Unopened plan');
    expect(html).toContain('Opened plan');
    expect(html).toContain('Member board');
    expect(menu([unopened], unopened)).toContain('Unopened plan');
  });
});
