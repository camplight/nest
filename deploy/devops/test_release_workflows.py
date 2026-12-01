import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
NATIVE = ROOT / '.github/workflows/native-host.yml'
CLI = ROOT / '.github/workflows/release-main.yml'
BUNDLE = 'nest-host-linux-x64.tar.gz.sigstore.json'


def job(path, name):
    """Return the text of one top-level job, without a YAML dependency."""
    lines = path.read_text().splitlines()
    start = lines.index(f'  {name}:')
    end = next((i for i in range(start + 1, len(lines)) if re.match(r'^  \S', lines[i])), len(lines))
    return '\n'.join(lines[start:end])


class NativePublishTest(unittest.TestCase):
    def setUp(self):
        self.publish = job(NATIVE, 'publish')

    def test_native_publish_attests_tarball(self):
        for permission in ('contents: write', 'id-token: write', 'attestations: write'):
            self.assertIn(permission, self.publish)
        self.assertRegex(self.publish, r'uses: actions/attest-build-provenance@[0-9a-f]{40}\b')
        self.assertIn('subject-path: /tmp/native-release/nest-host-linux-x64.tar.gz\n', self.publish + '\n')
        self.assertIn(BUNDLE, self.publish)

    def test_native_publish_never_replaces(self):
        self.assertNotIn('--clobber', self.publish)
        self.assertNotIn('gh release upload', self.publish)
        self.assertIn('already published; leaving it unchanged', self.publish)

    def test_native_publish_creates_draft_then_publishes(self):
        create = self.publish.index('gh release create')
        publish = self.publish.index('--draft=false')
        self.assertIn('--draft', self.publish[create:publish])
        self.assertLess(create, publish)

    def test_publish_actions_pinned_by_sha(self):
        uses = re.findall(r'uses: (\S+)', self.publish)
        self.assertTrue(uses)
        for action in uses:
            self.assertRegex(action, r'@[0-9a-f]{40}$')


class CliReleaseTest(unittest.TestCase):
    def test_cli_release_never_edits_existing(self):
        text = CLI.read_text()
        self.assertNotIn('--clobber', text)
        self.assertNotIn('gh release edit', text)
        self.assertNotIn('gh release upload', text)
        self.assertIn('already exists; refusing to change a published release', text)


if __name__ == '__main__':
    unittest.main()
