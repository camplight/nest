import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentSecretsView, readAgentSecrets, secretNameProblem, type AgentSecret, type AgentSecretsViewProps } from './AgentSecrets';

// Synthetic fixture rows in the engine's GET /api/secrets shape (names only, never values).
const rows = [
  { id: 's2', name: 'X_API_KEY', scope_type: 'private', scope_id: 'Pip', created_at: 1_790_000_000_000 },
  { id: 's1', name: 'NEST_CONNECTION_TOKEN', scope_type: 'private', scope_id: 'Pip', created_at: 1_790_000_000_000 },
  { id: 's3', name: 'OTHER_AGENT_KEY', scope_type: 'private', scope_id: 'Other', created_at: 1 },
  { id: 's4', name: 'TEAM_KEY', scope_type: 'team', scope_id: 'Pip', created_at: 1 },
  { id: 's5', name: 'PUBLIC_KEY', scope_type: 'public', scope_id: null, created_at: 1 },
  { id: 's6', name: 'MINE', scope_type: 'human', scope_id: 'Pip', created_at: 1 },
];
const secrets: AgentSecret[] = readAgentSecrets(rows, 'Pip');

const noop = () => undefined;
function render(props: Partial<AgentSecretsViewProps> = {}) {
  return renderToStaticMarkup(<AgentSecretsView agent="Pip" secrets={secrets} error={null} busy={false} confirming={null}
    formOpen={false} draftName="" nameLocked={false} filled={false} formError={null} rowError={null}
    onRetry={noop} onAdd={noop} onReplace={noop} onCancelForm={noop} onDraftName={noop} onFilled={noop} onSave={noop}
    onDelete={noop} onConfirmDelete={noop} onCancelDelete={noop} {...props} />);
}

describe('readAgentSecrets', () => {
  it('keeps only this agent’s private secrets, sorted by name, with Nest-managed ones marked', () => {
    expect(secrets).toEqual([
      { id: 's1', name: 'NEST_CONNECTION_TOKEN', savedAt: 1_790_000_000_000, managed: true },
      { id: 's2', name: 'X_API_KEY', savedAt: 1_790_000_000_000, managed: false },
    ]);
    for (const name of ['X_OAUTH_BUNDLE', 'NEST_CONTEXT_TOKEN'])
      expect(readAgentSecrets([{ id: 'x', name, scope_type: 'private', scope_id: 'Pip', created_at: 1 }], 'Pip')[0]?.managed).toBe(true);
  });
  it('rejects a response that is not a list of secrets so the card errors instead of breaking the page', () => {
    for (const body of [{}, null, [{ name: 'x' }], [{ id: 1, name: 'x', scope_type: 'private', created_at: 1 }]])
      expect(() => readAgentSecrets(body, 'Pip')).toThrow('Unexpected secrets response');
  });
});

describe('secretNameProblem', () => {
  it('accepts engine names and refuses invalid or Nest-managed ones', () => {
    expect(secretNameProblem('X_API_KEY')).toBeNull();
    expect(secretNameProblem('')).toBe('Use letters, numbers, dots, dashes or underscores.');
    expect(secretNameProblem('bad name!')).toBe('Use letters, numbers, dots, dashes or underscores.');
    expect(secretNameProblem('NEST_CONNECTION_TOKEN')).toBe('Nest manages this secret.');
    expect(secretNameProblem('X_OAUTH_BUNDLE')).toBe('Nest manages this secret.');
  });
});

describe('AgentSecretsView', () => {
  it('is a collapsed card whose summary counts the saved secrets', () => {
    const html = render();
    expect(html).toMatch(/^<section[^>]*><details class="agent-collapsible"><summary><h2 id="agent-secrets-title">Secrets<\/h2><span[^>]*>2 saved<\/span><\/summary>/);
    expect(render({ secrets: [] })).toContain('>0 saved<');
  });
  it('lists names with Replace and Delete, and managed secrets without buttons', () => {
    const html = render();
    expect(html).toContain('<h2 id="agent-secrets-title">Secrets</h2>');
    expect(html).toContain('X_API_KEY');
    expect(html).toContain('aria-label="Replace X_API_KEY"');
    expect(html).toContain('aria-label="Delete X_API_KEY"');
    expect(html).toContain('Managed by Nest');
    expect(html).not.toContain('aria-label="Delete NEST_CONNECTION_TOKEN"');
    expect(html).not.toContain('aria-label="Replace NEST_CONNECTION_TOKEN"');
    expect(html).toContain('>Add secret</button>');
  });
  it('says when there are none', () => {
    expect(render({ secrets: [] })).toContain('No secrets saved for Pip yet.');
  });
  it('never renders a value into the markup and says when a save replaces a saved value', () => {
    const html = render({ formOpen: true, draftName: 'X_API_KEY', filled: true });
    expect(html).toMatch(/<input[^>]*type="password"/);
    expect(html).not.toMatch(/<input[^>]*type="password"[^>]*value=/);
    expect(html).toContain('Replaces the saved value');
    expect(render({ formOpen: true, draftName: 'NEW_KEY', filled: true })).not.toContain('Replaces the saved value');
  });
  it('keeps Save disabled until the name is valid and a value is typed', () => {
    const save = /<button[^>]*disabled=""[^>]*>Save secret<\/button>/;
    expect(render({ formOpen: true, draftName: 'NEW_KEY', filled: false })).toMatch(save);
    expect(render({ formOpen: true, draftName: 'bad name!', filled: true })).toMatch(save);
    expect(render({ formOpen: true, draftName: 'NEST_CONNECTION_TOKEN', filled: true })).toMatch(save);
    expect(render({ formOpen: true, draftName: 'bad name!', filled: true })).toContain('Use letters, numbers, dots, dashes or underscores.');
    expect(render({ formOpen: true, draftName: 'NEW_KEY', filled: true })).not.toMatch(save);
  });
  it('fixes the name when replacing', () => {
    expect(render({ formOpen: true, draftName: 'X_API_KEY', nameLocked: true })).toMatch(/<input[^>]*-name"[^>]*readonly=""[^>]*value="X_API_KEY"/);
  });
  it('asks before deleting', () => {
    const html = render({ confirming: 's2' });
    expect(html).toContain('Delete X_API_KEY? The agent loses access to it.');
    expect(html).toContain('>Cancel</button>');
  });
  it('shows a load failure with a retry and keeps buttons type=button inside the settings form', () => {
    const failed = render({ secrets: null, error: 'Could not load secrets.' });
    expect(failed).toContain('Could not load secrets.');
    expect(failed).toContain('>Try again</button>');
    expect(render({ formOpen: true })).not.toMatch(/<button(?![^>]*type="button")/);
  });
});
