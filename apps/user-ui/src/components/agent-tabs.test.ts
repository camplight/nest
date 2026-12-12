import {describe, expect, it} from 'vitest';
import {readAgentTab} from './agent-tabs';

describe('agent page tab', () => {
  it('?tab=settings gives settings and a missing tab gives chats', () => {
    expect(readAgentTab(new URLSearchParams('view=agents&agent=Moss&tab=settings'))).toBe('settings');
    expect(readAgentTab(new URLSearchParams('view=agents&agent=Moss'))).toBe('chats');
    expect(readAgentTab(new URLSearchParams('view=agents&agent=Moss&tab=connections'))).toBe('connections');
    expect(readAgentTab(new URLSearchParams('view=agents&tab=requests'))).toBe('chats');
  });
});
