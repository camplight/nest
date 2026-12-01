import {describe, expect, it} from 'vitest';
import {execFileSync} from 'node:child_process';
import {lstatSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';

// Camplight's live instance data (host, IPs, provider IDs, operator names and
// personal paths) belongs in the private instance repository, not here.
// Product attribution (LICENSE, NOTICE, camplight/* links, default branding) stays.
// Case variants are listed explicitly: a case-insensitive "naska" also matches
// unrelated identifiers such as `onAskAssistant`.
export const INSTANCE_DATA = /nest\.camplight\.net|172\.105\.78\.86|106230482|173212963|[Vv]italiy|[Nn]aska|[Kk]ibrit|\/Users\/altras/;

const SELF = 'scripts/check-instance-data.test.ts';
const EXCLUDED = (path: string) => path.startsWith('vendor/') || path === 'LICENSE' || path === 'NOTICE' || path === SELF;

export function findInstanceData(root: string) {
  const files = execFileSync('git', ['ls-files', '-z'], {cwd: root, encoding: 'utf8'}).split('\0').filter(Boolean);
  const hits: string[] = [];
  for (const path of files) {
    if (EXCLUDED(path)) continue;
    const full = join(root, path);
    let stat;
    try { stat = lstatSync(full); } catch { continue; } // deleted in the working tree
    if (!stat.isFile()) continue; // gitlinks and symlinks
    const content = readFileSync(full);
    if (content.includes(0)) continue; // binary assets are reviewed by hand
    content.toString('utf8').split('\n').forEach((line, index) => {
      if (INSTANCE_DATA.test(line)) hits.push(`${path}:${index + 1}: ${line.trim().slice(0, 160)}`);
    });
  }
  return hits;
}

describe('public repository instance data guard', () => {
  it('keeps Camplight instance data out of tracked files', () => {
    expect(findInstanceData(resolve(import.meta.dirname, '..'))).toEqual([]);
  });

  it('flags each instance-data marker', () => {
    for (const sample of ['https://nest.camplight.net/', '172.105.78.86', 'linode 106230482', 'firewall 173212963', 'Vitaliy', 'vitaliy@example.com', 'Naska', 'naska@example.com', 'kibrit demo', 'Kibrit', '/Users/altras/www']) {
      expect(INSTANCE_DATA.test(sample), sample).toBe(true);
    }
    expect(INSTANCE_DATA.test('https://github.com/camplight/nest')).toBe(false);
    expect(INSTANCE_DATA.test('onAskAssistant')).toBe(false);
  });
});
