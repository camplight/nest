import {describe,expect,it} from 'vitest';
import {agentSettingsHref,canEditAgent} from './agent-edit';

describe('agent edit',()=>{
  it('a team agent or one\'s own private agent can be edited; someone else\'s private agent cannot',()=>{
    expect(canEditAgent({visibility:'PUBLIC',ownerHumanId:'other'},'me')).toBe(true);
    expect(canEditAgent({ownerHumanId:'other'},'me')).toBe(true);
    expect(canEditAgent({visibility:'PRIVATE',ownerHumanId:'me'},'me')).toBe(true);
    expect(canEditAgent({visibility:'PRIVATE',ownerHumanId:'other'},'me')).toBe(false);
    expect(canEditAgent({visibility:'PRIVATE',ownerHumanId:null},null)).toBe(false);
    expect(canEditAgent(undefined,'me')).toBe(false);
  });
  it('links to the agent\'s settings tab',()=>{
    expect(agentSettingsHref('EU Tenders')).toBe('/?view=agents&agent=EU%20Tenders&tab=settings');
  });
});
