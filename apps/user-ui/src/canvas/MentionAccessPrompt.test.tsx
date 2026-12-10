import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {MentionAccessPrompt} from './MentionAccessPrompt';

const noop = () => {};
const prompt = (mode: 'share' | 'ask') => renderToStaticMarkup(<MentionAccessPrompt name="blagoi" mode={mode} ownerName="ivo" canvasName="Forum Business"
  busy={false} error="" onShare={noop} onAsk={noop} onDismiss={noop}/>);

describe('MentionAccessPrompt', () => {
  it('offers the owner to share the canvas with the person they mentioned', () => {
    const html = prompt('share');
    expect(html).toContain('blagoi can&#x27;t open this canvas');
    expect(html).toContain('They get the mention, but the chat opens on Forum Business. Share it with them?');
    for (const label of ['Share · can view', 'Share · can edit', 'Not now']) expect(html).toContain(`>${label}</button>`);
  });
  it('offers an editor to ask the owner', () => {
    const html = prompt('ask');
    expect(html).toContain('Only ivo (the owner) can share it. Ask them?');
    expect(html).toContain('>Ask ivo to share</button>');
    expect(html).not.toContain('Share · can edit');
  });
});
