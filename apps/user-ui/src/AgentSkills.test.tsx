import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentSkillsView, readSkillState, type AgentSkillState } from './AgentSkills';

const state: AgentSkillState = {
  workspace: [{ name: 'social-publisher', description: 'Publishes owner-approved Trello cards.', enabled: true }],
  shared: [
    { name: 'secrets', description: 'Manage secret keys.', enabled: false },
    { name: 'nest-connections', description: 'Use connected apps.', enabled: true, managed: 'app-access' },
  ],
};

function render(value: AgentSkillState | null, options: { busy?: string | null; rowErrors?: Record<string, string>; error?: string | null } = {}) {
  return renderToStaticMarkup(<AgentSkillsView agentName="Publisher" state={value} error={options.error ?? null} busy={options.busy ?? null} rowErrors={options.rowErrors ?? {}} onToggle={() => undefined} onRetry={() => undefined} />);
}

it('groups the agent’s own skills and shared skills behind accessible switches', () => {
  const html = render(state);
  expect(html).toContain('Built by Publisher');
  expect(html).toContain('Shared skills');
  expect(html.match(/role="switch"/g)).toHaveLength(3);
  expect(html).toContain('aria-checked="true" aria-labelledby="agent-skill-workspace-social-publisher-name"');
  expect(html).toContain('aria-checked="false" aria-labelledby="agent-skill-shared-secrets-name"');
  expect(html).toContain('Publishes owner-approved Trello cards.');
});

it('marks App access as managed and does not let it be switched here', () => {
  const html = render(state);
  expect(html).toContain('(managed by App access)');
  expect(html).toMatch(/aria-labelledby="agent-skill-shared-nest-connections-name"[^>]*disabled/);
  expect(html).not.toMatch(/aria-labelledby="agent-skill-shared-secrets-name"[^>]*disabled/);
});

it('hides the built-by group when the agent wrote no skills', () => {
  const html = render({ ...state, workspace: [] });
  expect(html).not.toContain('Built by');
  expect(html).toContain('Shared skills');
});

it('shows per-row progress and errors and locks other switches while one updates', () => {
  const html = render(state, { busy: 'secrets', rowErrors: { 'social-publisher': 'Turning on skills this agent wrote needs the Nest System agent.' } });
  expect(html).toContain('Updating…');
  expect(html).toContain('role="alert">Turning on skills this agent wrote needs the Nest System agent.');
  expect(html.match(/disabled=""/g)).toHaveLength(3);
});

it('offers a retry when skills cannot be loaded', () => {
  const html = render(null, { error: 'Could not load skills.' });
  expect(html).toContain('Could not load skills.');
  expect(html).toContain('Try again');
});

it('rejects responses that are not a skills listing so the card errors instead of breaking the agent page', () => {
  expect(readSkillState(state)).toEqual(state);
  for (const body of [[], null, {}, { workspace: [], shared: {} }, { workspace: [{ name: 'x' }], shared: [] }]) expect(() => readSkillState(body)).toThrow('Unexpected skills response');
});
