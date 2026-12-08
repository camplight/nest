import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

const root = resolve(import.meta.dirname, '../..');
const guard = resolve(root, 'scripts/security/artex-task-guard.sh');

function runGuard(env = {}) {
  return spawnSync('bash', [guard], {
    cwd: root,
    env: {...process.env, ...env},
    encoding: 'utf8',
  });
}

describe('ARTEX task approval guard', () => {
  it('is side-effect free by default and never requires approval for dry-run', () => {
    const result = runGuard({DRY_RUN: '1', APPROVED: '0'});
    assert.equal(result.status, 0);
    assert.match(result.stdout, /DRY_RUN: no ARTEX task API call/);
  });

  it('refuses task creation without explicit approval', () => {
    const result = runGuard({DRY_RUN: '0', APPROVED: '0'});
    assert.equal(result.status, 2);
    assert.match(result.stderr, /refusing to create ARTEX task without APPROVED=1/);
  });

  it('allows task creation only after explicit approval', () => {
    const result = runGuard({DRY_RUN: '0', APPROVED: '1'});
    assert.equal(result.status, 0);
    assert.match(result.stdout, /APPROVAL_OK/);
  });

  it('pins provisioning to the immutable assessment tag', () => {
    const config = readFileSync(resolve(root, 'night.toml'), 'utf8');
    assert.match(config, /^ref = "pentest\/main-20261206-d0f45672d01f"$/m);
  });
});
