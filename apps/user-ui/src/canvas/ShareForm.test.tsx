import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ChatRemovalQuestion, ShareForm} from './ShareDialog';

const noop = () => {};
const form = (over: Partial<Parameters<typeof ShareForm>[0]> = {}) => renderToStaticMarkup(<ShareForm group="g" visibility="workspace" workspaceRole="edit"
  roles={new Map([['m', 'view']])} people={[{id: 'm', username: 'mate'}, {id: 'b', username: 'ben'}]} asked={new Map([['b', 'edit']])} query="" losing={[]}
  onVisibility={noop} onWorkspaceRole={noop} onRole={noop} onQuery={noop} {...over}/>);

describe('ShareForm', () => {
  it('offers everyone in the workspace, with its role', () => {
    const html = form();
    expect(html).toContain('Everyone in the workspace');
    expect(html).toMatch(/<input[^>]*checked=""[^>]*\/>Everyone in the workspace/);
    expect(html).toContain('aria-label="Everyone&#x27;s access"');
  });
  it('shows a chosen viewer as an editor while everyone can edit, and who asked', () => {
    const html = form();
    expect(html).toContain('Can edit (everyone can)');
    expect(html).toContain('asked to edit');
  });
  it('says who would lose edit when switching back to chosen people', () => {
    expect(form({visibility: 'shared', workspaceRole: null, losing: ['mate']})).toContain('mate would go back to view.');
  });
  it('says that everyone who can open the canvas joins its chats', () => {
    expect(form()).toContain('Everyone who can open this canvas joins every chat on it.');
    expect(form()).not.toContain('Each chat keeps its own access');
  });
});

describe('ChatRemovalQuestion', () => {
  it('asks whether people losing the canvas leave the chats they joined through it', () => {
    const html = renderToStaticMarkup(<ChatRemovalQuestion names={['ben', 'cat']} busy={false} onAnswer={noop}/>);
    expect(html).toContain('Also remove ben and cat from the chats they joined through this canvas?');
    expect(html).toContain('Chats they created or were already in stay theirs.');
    expect(html).toContain('>Remove from chats</button>');
    expect(html).toContain('>Keep them in the chats</button>');
  });
});
