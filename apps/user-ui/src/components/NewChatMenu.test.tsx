import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {NewChatButton, NewChatPicker, pickerAgents, pickerKeyAction} from './NewChatMenu';

const noop = () => undefined;
const button = (over: Partial<Parameters<typeof NewChatButton>[0]> = {}) => renderToStaticMarkup(
  <NewChatButton personalAgent="Moss" busy={false} canvas defaultOpen onNewChat={noop} onPicker={noop} onProject={noop} onCanvas={noop} {...over}/>);

describe('NewChatMenu', () => {
  it('pickerAgents never includes the service agent and lists mine first', () => {
    const list = pickerAgents([{name: 'Team'}, {name: 'Switchyard', ownerHumanId: 'u1'}, {name: 'Moss', ownerHumanId: 'u1'}], 'u1', 'Switchyard');
    expect(list.map(agent => agent.name)).toEqual(['Moss', 'Team']);
    expect(list.map(agent => agent.mine)).toEqual([true, false]);
  });
  it('button label is New chat', () => { expect(button({defaultOpen: false})).toContain('New chat'); });
  it('menu hides New chat with <agent> without a personal agent', () => {
    expect(button()).toContain('New chat with Moss');
    const none = button({personalAgent: null});
    expect(none).not.toMatch(/New chat with [A-Z]/);
    expect(none).toContain('New chat with…');
  });
  it('New canvas only when canvas', () => {
    expect(button()).toContain('New canvas');
    expect(button({canvas: false})).not.toContain('New canvas');
  });
  it('picker shows shared agents without checkboxes', () => {
    const html = renderToStaticMarkup(<NewChatPicker agents={[{name: 'Moss', mine: true}]} people={[{id: 'p1', name: 'Maria'}]}
      shared={[{name: 'Maria assistant', owner: 'Maria'}]} onStart={noop} onOpenShared={noop} onClose={noop}/>);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html).toContain('Maria assistant');
    expect(html).toContain('Owned by Maria');
  });
  it('Start chat disabled with nothing picked', () => {
    const picker = (preselect: string[]) => renderToStaticMarkup(<NewChatPicker agents={[{name: 'Moss', mine: true}]} people={[]} shared={[]}
      preselect={preselect} onStart={noop} onOpenShared={noop} onClose={noop}/>);
    expect(picker([])).toMatch(/<button[^>]*disabled[^>]*>Start chat/);
    expect(picker(['Moss'])).not.toMatch(/<button[^>]*disabled[^>]*>Start chat/);
  });
});

describe('pickerKeyAction', () => {
  it('Escape closes and Enter starts, except on another button', () => {
    expect(pickerKeyAction({key: 'Escape', isComposing: false}, false)).toBe('close');
    expect(pickerKeyAction({key: 'Enter', isComposing: false}, false)).toBe('start');
    expect(pickerKeyAction({key: 'Enter', isComposing: false}, true)).toBeNull();
    expect(pickerKeyAction({key: 'a', isComposing: false}, false)).toBeNull();
  });
  it('does nothing while an input method composes (Enter and Escape belong to the IME)', () => {
    expect(pickerKeyAction({key: 'Enter', isComposing: true}, false)).toBeNull();
    expect(pickerKeyAction({key: 'Escape', isComposing: true}, false)).toBeNull();
  });
});
