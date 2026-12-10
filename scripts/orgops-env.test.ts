import {afterEach, describe, expect, it, test, vi} from 'vitest';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {configureOrgOpsEnv, refreshBundledSkill} from './orgops-env';

const roots: string[] = [];
afterEach(() => {for (const root of roots.splice(0)) rmSync(root, {recursive: true, force: true});});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'nest-native-links-')); roots.push(root);
  const engine = join(root, 'persistent-engine'), files = join(root, 'persistent-files'), old = join(root, 'old-release');
  mkdirSync(join(engine, 'engine', 'skills'), {recursive: true}); mkdirSync(files); mkdirSync(old);
  writeFileSync(join(files, 'upload.txt'), 'preserved upload'); writeFileSync(join(engine, 'identity'), 'same runner');
  symlinkSync(engine, join(old, '.nest-data'), 'junction'); symlinkSync(files, join(old, 'files'), 'junction');
  return {root, engine, files, old};
}
function configure(f: ReturnType<typeof fixture>) {
  execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', "import {configureOrgOpsEnv} from './scripts/orgops-env.ts'; configureOrgOpsEnv();"], {
    cwd: resolve(import.meta.dirname, '..'),
    env: {PATH: process.env.PATH, NEST_ENGINE_DATA_DIR: f.engine, NEST_FILES_DIR: f.files, NEST_RUNNER_ID_FILE: join(f.engine, 'runner-id')},
  });
}

describe('persistent native runtime links', () => {
  it('uploads and engine aliases survive retiring the release they previously referenced', () => {
    const f = fixture();
    const project = join(f.engine, 'engine');
    symlinkSync(join(f.old, '.nest-data'), join(project, '.nest-data'), 'junction');
    symlinkSync(join(f.old, '.nest-data'), join(project, '.orgops-data'), 'junction');
    symlinkSync(join(f.old, 'files'), join(project, 'files'), 'junction');
    configure(f); rmSync(f.old, {recursive: true}); configure(f);
    expect(readFileSync(join(project, 'files/upload.txt'), 'utf8')).toBe('preserved upload');
    expect(readFileSync(join(project, '.nest-data/identity'), 'utf8')).toBe('same runner');
    expect(readFileSync(join(project, '.orgops-data/identity'), 'utf8')).toBe('same runner');
    expect(readlinkSync(join(project, 'files'))).toBe(f.files);
  });
  it('preserves existing real directories and their contents', () => {
    const f = fixture();
    const existing = join(f.engine, 'engine', 'files'); mkdirSync(existing); writeFileSync(join(existing, 'kept'), 'user data');
    configure(f);
    expect(readFileSync(join(existing, 'kept'), 'utf8')).toBe('user data');
  });
});

for (const component of ["api", "runner"] as const)
  test(`launcher excludes provider service keys from ${component} and seeds Nest skill`, () => {
    const previous = { ...process.env },
      dir = mkdtempSync(join(tmpdir(), "nest-skill-launch-"));
    try {
      vi.stubEnv("NEST_ENGINE_DATA_DIR", dir);
      vi.stubEnv("NEST_COMPOSIO_API_KEY", "test-private");
      vi.stubEnv("NEST_UNIPILE_API_KEY", "test-private");
      vi.stubEnv("ORGOPS_UNIPILE_API_KEY", "test-private");
      vi.stubEnv("ORGOPS_COMPOSIO_API_KEY", "test-private");
      vi.stubEnv("NEST_CONNECTION_METADATA_TOKEN", "test-private");
      vi.stubEnv("NEST_MANAGEMENT_AGENT_NAME", "NestSystem");
      vi.stubEnv("NEST_MANAGEMENT_AGENT_ID", "operator-pinned-id");
      vi.stubEnv("ORGOPS_CONNECTION_METADATA_TOKEN", "test-private");
      const result = configureOrgOpsEnv(component);
      for (const key of [
        "NEST_COMPOSIO_API_KEY",
        "NEST_UNIPILE_API_KEY",
        "ORGOPS_UNIPILE_API_KEY",
        "ORGOPS_COMPOSIO_API_KEY",
        "NEST_CONNECTION_METADATA_TOKEN",
        "NEST_MANAGEMENT_AGENT_NAME",
        "NEST_MANAGEMENT_AGENT_ID",
        "ORGOPS_CONNECTION_METADATA_TOKEN",
      ])
        expect(process.env[key]).toBeUndefined();
      expect(
        readFileSync(
          join(result.projectRoot, "skills/nest-connections/SKILL.md"),
          "utf8",
        ),
      ).toContain("name: nest-connections");
      const contextSkill = join(result.projectRoot, "skills/nest-context/SKILL.md");
      expect(readFileSync(contextSkill, "utf8")).toContain("name: nest-context");
      // Runtime copies are copy-if-missing: an existing copy is never overwritten.
      writeFileSync(contextSkill, "runtime copy");
      configureOrgOpsEnv(component);
      expect(readFileSync(contextSkill, "utf8")).toBe("runtime copy");
    } finally {
      process.env = previous;
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

test('replaces the runtime nest-connections copy only when the bundled version changes', () => {
  const root = mkdtempSync(join(tmpdir(), 'nest-skill-refresh-')); roots.push(root);
  const source = join(root, 'bundled'), target = join(root, 'runtime');
  mkdirSync(source); mkdirSync(target);
  writeFileSync(join(source, 'skill.json'), JSON.stringify({version: '1.1.0'})); writeFileSync(join(source, 'SKILL.md'), 'new');
  writeFileSync(join(target, 'skill.json'), JSON.stringify({version: '1.1.0'})); writeFileSync(join(target, 'SKILL.md'), 'same version');
  refreshBundledSkill(source, target);
  expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe('same version');
  writeFileSync(join(target, 'skill.json'), JSON.stringify({version: '1.0.0'})); writeFileSync(join(target, 'stale.txt'), 'old');
  refreshBundledSkill(source, target);
  expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe('new');
  expect(() => readFileSync(join(target, 'stale.txt'))).toThrow();
  rmSync(target, {recursive: true});
  refreshBundledSkill(source, target);
  expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe('new');
});

describe('event retention', () => {
  const retention = (env: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), 'nest-retention-')); roots.push(dir);
    vi.stubEnv('NEST_ENGINE_DATA_DIR', dir);
    vi.stubEnv('ORGOPS_EVENT_RETENTION_DAYS', undefined);
    vi.stubEnv('NEST_EVENT_RETENTION_DAYS', undefined);
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    try { configureOrgOpsEnv(); return process.env.ORGOPS_EVENT_RETENTION_DAYS; }
    finally { vi.unstubAllEnvs(); }
  };
  it('uses the OrgOps default of 30 days when unset', () => expect(retention({})).toBe('30'));
  it('honors the Nest and engine settings, including 0 to disable', () => {
    expect(retention({NEST_EVENT_RETENTION_DAYS: '0'})).toBe('0');
    expect(retention({ORGOPS_EVENT_RETENTION_DAYS: '90'})).toBe('90');
  });
});
