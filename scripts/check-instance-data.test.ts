import {describe, expect, it} from 'vitest';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {lstatSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';

// Camplight's live instance data (host, IPs, provider IDs, operator names and
// personal paths) belongs in the private instance repository, not here.
// Product attribution (LICENSE, NOTICE, camplight/* links, default branding) stays.
// The markers are stored only as SHA-256 hashes so this guard does not itself
// publish the values it protects. To add one, append sha256(lowercased value).
export const INSTANCE_DATA_HASHES = new Set([
  'cd5054b4c8028f8ab533c8e5c950b5e0d9339e1a64ed4e9f43689495dcab8d04', // instance host name
  'd7064ddf6d7e5372d31c86bc7a33842f4608bdafcbf182e9aed96d06658e6f60', // instance IPv4
  'c60924621234eba1ffc37e339ac93a6d7047a2503d3641f0863fb2f19a6274bc', // provider instance ID
  'e4c6c90a76851e370e11bd2238c862c24e2460db1aea2400cc166d32c72fde98', // provider firewall ID
  '446c93321d40f5d60410f5a3d2f68b022b663cce699b2c18ac9ef2ef3a18e8c6', // operator first name
  '2d22682116f2ebb4fcdd22f0fc42c5a7cbf4da9433266d74b20cd713a2de4032', // operator first name
  'ab9961b5ee6e710e1c885fbd70727c887c71a4f9d245b59fbda8101cd2b93d72', // live demo slug
  '054ed6fbc55c895012c8a44ecd69cd22924ac8dad291f8929c8a866ca7e07440', // personal account name
]);

const EXCLUDED = (path: string) => path.startsWith('vendor/') || path === 'LICENSE' || path === 'NOTICE';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

// Whole tokens only: host names, IPv4 addresses, long digit runs and words split
// at camelCase boundaries, so `PuffName` matches `name` but unrelated
// identifiers that merely contain the same letters do not.
export function candidates(line: string) {
  const found = new Set<string>();
  for (const match of line.matchAll(/[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi)) found.add(match[0].toLowerCase());
  for (const match of line.matchAll(/\d{6,12}/g)) found.add(match[0]);
  for (const word of line.match(/[A-Za-z]+/g) ?? []) {
    found.add(word.toLowerCase());
    for (const part of word.split(/(?<=[a-z])(?=[A-Z])/)) found.add(part.toLowerCase());
  }
  return found;
}

export function findInstanceData(root: string, hashes: Set<string> = INSTANCE_DATA_HASHES) {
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
      if ([...candidates(line)].some(token => hashes.has(sha256(token)))) hits.push(`${path}:${index + 1}`);
    });
  }
  return hits;
}

describe('public repository instance data guard', () => {
  it('keeps Camplight instance data out of tracked files', () => {
    expect(findInstanceData(resolve(import.meta.dirname, '..'))).toEqual([]);
  });

  it('matches hosts, addresses, IDs and camelCase name parts as whole tokens', () => {
    const marked = new Set(['ops.example.test', '203.0.113.7', '123456789', 'zelda'].map(sha256));
    const hit = (line: string) => [...candidates(line)].some(token => marked.has(sha256(token)));
    expect(hit('see https://ops.example.test/health')).toBe(true);
    expect(hit('ssh root@203.0.113.7')).toBe(true);
    expect(hit('instance 123456789')).toBe(true);
    expect(hit('@PuffZelda joined')).toBe(true);
    expect(hit('ZELDA')).toBe(true);
    expect(hit('onZeldaxAssistant')).toBe(false);
    expect(hit('https://github.com/camplight/nest')).toBe(false);
  });
});
