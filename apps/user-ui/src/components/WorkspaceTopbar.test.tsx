import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {WorkspaceTopbar} from './WorkspaceTopbar';

const render = (props: Partial<Parameters<typeof WorkspaceTopbar>[0]> = {}) =>
  renderToStaticMarkup(<WorkspaceTopbar onMenu={() => undefined} {...props}/>);

describe('WorkspaceTopbar', () => {
  it('renders nothing on desktop without leading or actions', () => {
    // The header stays in the markup for the phone Menu button; CSS hides the bare bar above phone width.
    expect(render()).toContain('workspace-topbar-bare');
    expect(render({leading: <h1>Title</h1>})).not.toContain('workspace-topbar-bare');
    expect(render({actions: <input/>})).not.toContain('workspace-topbar-bare');
  });
  it('never renders theme, bell, settings or account controls', () => {
    const html = render({leading: <h1>Title</h1>, actions: <input/>});
    for (const text of ['Workspace settings', 'Notifications', 'Sign out', 'Account', 'Quick tour']) expect(html).not.toContain(text);
  });
  it('renders the Menu button', () => {
    expect(render()).toContain('>Menu<');
  });
});
