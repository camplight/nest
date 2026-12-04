import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentSkillsView, readSkillState, type AgentSkillState, type SkillTab } from './AgentSkills';

const state: AgentSkillState = {
  workspace: [{ name: 'social-publisher', description: 'Publishes owner-approved Trello cards.', enabled: true }],
  shared: [
    { name: 'secrets', description: 'Manage secret keys.', enabled: false },
    { name: 'nest-connections', description: 'Use connected apps.', enabled: true, managed: 'app-access' },
  ],
  community: [
    { name: 'acceptance-review', description: 'Review evidence against acceptance criteria.', enabled: false, installed: true },
    { name: 'weekly-pulse', description: 'Summarise the week for the team.', enabled: false, installed: false },
  ],
};

function render(value: AgentSkillState | null, options: { busy?: string | null; rowErrors?: Record<string, string>; error?: string | null; tab?: SkillTab } = {}) {
  return renderToStaticMarkup(<AgentSkillsView agentName="Publisher" state={value} error={options.error ?? null} busy={options.busy ?? null} rowErrors={options.rowErrors ?? {}}
    tab={options.tab ?? null} onTab={() => undefined} onToggle={() => undefined} onRetry={() => undefined} />);
}

it('is a collapsed card whose summary counts the skills that are on', () => {
  const html = render(state);
  expect(html).toMatch(/^<section[^>]*><details class="agent-collapsible"><summary>/);
  expect(html).not.toContain('<details class="agent-collapsible" open');
  expect(html).toContain('<h2 id="agent-skills-title">Skills</h2>');
  expect(html).toContain('2 on');
});

it('splits skills into Private, Shared and Community tabs with on/total counts', () => {
  const html = render(state);
  expect(html).toContain('role="tablist"');
  expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>Private <span[^>]*>1\/1<\/span>/);
  expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*>Shared <span[^>]*>1\/2<\/span>/);
  expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*>Community <span[^>]*>0\/2<\/span>/);
  expect(html.match(/<button[^>]*role="tab"/g)?.every(tag => tag.includes('type="button"'))).toBe(true);
});

it('opens on Private when the agent wrote skills, otherwise on Shared', () => {
  expect(render(state)).toContain('Skills Publisher wrote in its own workspace.');
  expect(render({ ...state, workspace: [] })).toContain('Built-in skills every agent here can use.');
});

it('shows only the selected tab’s switches', () => {
  const priv = render(state, { tab: 'private' });
  expect(priv.match(/role="switch"/g)).toHaveLength(1);
  expect(priv).toContain('aria-checked="true" aria-labelledby="agent-skill-workspace-social-publisher-name"');
  const shared = render(state, { tab: 'shared' });
  expect(shared).toContain('aria-checked="false" aria-labelledby="agent-skill-shared-secrets-name"');
  const community = render(state, { tab: 'community' });
  expect(community).toContain('Skills from this Nest’s Community catalog. Turning on one that is not installed installs it for Publisher.');
  expect(community).toContain('aria-labelledby="agent-skill-community-acceptance-review-name"');
});

it('explains empty tabs', () => {
  expect(render({ ...state, workspace: [] }, { tab: 'private' })).toContain('Publisher has not written any skills yet.');
  expect(render({ ...state, community: [] }, { tab: 'community' })).toContain('The Community catalog has no skills yet. Share one from Community.');
});

it('marks App access as managed and does not let it be switched here', () => {
  const html = render(state, { tab: 'shared' });
  expect(html).toContain('(managed by App access)');
  expect(html).toMatch(/aria-labelledby="agent-skill-shared-nest-connections-name"[^>]*disabled/);
  expect(html).not.toMatch(/aria-labelledby="agent-skill-shared-secrets-name"[^>]*disabled/);
});

it('shows per-row progress and errors and locks other switches while one updates', () => {
  const html = render(state, { tab: 'shared', busy: 'secrets', rowErrors: { secrets: 'Could not update this skill. Please retry.' } });
  expect(html).toContain('Updating…');
  expect(html).toContain('role="alert">Could not update this skill. Please retry.');
  expect(html.match(/role="switch"[^>]*disabled=""/g)).toHaveLength(2);
});

it('offers a retry when skills cannot be loaded', () => {
  const html = render(null, { error: 'Could not load skills.' });
  expect(html).toContain('Could not load skills.');
  expect(html).toContain('Try again');
});

it('rejects responses that are not a skills listing so the card errors instead of breaking the agent page', () => {
  expect(readSkillState(state)).toEqual(state);
  // An API without the community group still renders, with no community skills.
  expect(readSkillState({ workspace: state.workspace, shared: state.shared })).toEqual({ ...state, community: [] });
  for (const body of [[], null, {}, { workspace: [], shared: {} }, { workspace: [{ name: 'x' }], shared: [] }, { workspace: [], shared: [], community: {} }]) expect(() => readSkillState(body)).toThrow('Unexpected skills response');
});

it('says which Community skills are not installed yet, and that turning one on installs it', () => {
  const html = render(state, { tab: 'community' });
  expect(html.match(/Not installed\. Turning it on installs it\./g)).toHaveLength(1);
  expect(html).toMatch(/weekly-pulse[\s\S]*Not installed/);
  const installing = render(state, { tab: 'community', busy: 'weekly-pulse' });
  expect(installing).toContain('<small role="status">Installing…</small>');
  expect(installing).not.toContain('Not installed.');
  expect(render(state, { tab: 'community', busy: 'acceptance-review' })).toContain('<small role="status">Updating…</small>');
  expect(() => readSkillState({ ...state, community: [{ name: 'x', description: '', enabled: false, installed: 'no' }] })).toThrow('Unexpected skills response');
});
