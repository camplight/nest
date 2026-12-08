from pathlib import Path
import os
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from native_ops_release import ReleaseRejected
from native_ops_source import PublicReleaseSource, SourcePolicy, curl_fetch, offline_run
from native_ops_v2 import Release

COMMIT = 'a' * 40
ACTIVE = 'd' * 40
URL = f'https://github.com/camplight/nest/releases/download/native-{COMMIT}/nest-host-linux-x64.tar.gz'


def release(**overrides):
    return Release(**(dict(repository='camplight/nest', commit=COMMIT, tag=f'native-{COMMIT}',
                           asset='nest-host-linux-x64.tar.gz', sha256='b' * 64) | overrides))


class PublicSourceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.gh = self.root / 'gh'
        self.gh.write_text('#!/bin/sh\nexit 0\n')
        self.gh.chmod(0o755)
        self.trusted = self.root / 'trusted_root.jsonl'
        self.trusted.write_text('{"mediaType": "fixture"}\n')
        self.trusted.chmod(0o600)
        self.policy = SourcePolicy('camplight/nest', 'camplight/nest/.github/workflows/native-host.yml',
                                   self.gh, self.trusted)
        self.fetched = []
        self.runs = []
        self.queries = []
        self.status = 0
        self.compare = {'status': 'ahead'}
        self.artifact = self.root / 'staged.tar.gz'
        self.artifact.write_bytes(b'artifact')

    def fake_fetch(self, url, dest, cap, timeout):
        self.fetched.append((url, cap))
        dest.write_bytes(b'downloaded')

    def fake_run(self, argv, env, timeout):
        home, config = Path(env['HOME']), Path(env['GH_CONFIG_DIR'])
        self.runs.append((argv, dict(env), home.is_dir() and not any(home.iterdir()),
                          config.is_dir() and not any(config.iterdir()), home != config))
        return self.status

    def read_json(self, url, timeout):
        self.queries.append((url, timeout))
        if isinstance(self.compare, Exception):
            raise self.compare
        return self.compare

    def source(self, **overrides):
        options = dict(fetch=self.fake_fetch, run=self.fake_run, read_json=self.read_json, scratch=self.root,
                       owner=os.geteuid())
        return PublicReleaseSource(overrides.pop('policy', self.policy), **(options | overrides))

    def test_open_asset_downloads_exact_public_url(self):
        with self.source().open_asset(release()) as stream:
            self.assertEqual(stream.read(), b'downloaded')
        self.assertEqual(self.fetched, [(URL, 2 * 1024 ** 3)])
        self.assertEqual([p.name for p in self.root.iterdir() if p.name.startswith('v2-')], [])
        for bad in (dict(repository='other/nest'), dict(commit='A' * 40), dict(tag='native-' + 'c' * 40),
                    dict(asset='../nest-host-linux-x64.tar.gz')):
            with self.subTest(bad=bad), self.assertRaises(ReleaseRejected):
                self.source().open_asset(release(**bad))
        self.assertEqual(len(self.fetched), 1)

    def test_verify_runs_offline_pinned_gh_with_exact_identity(self):
        with patch_environ(GH_TOKEN='secret', GITHUB_TOKEN='secret', HOME='/root'):
            self.source().verify_provenance(release(), self.artifact)
        self.assertEqual(self.fetched, [(URL + '.sigstore.json', 1024 ** 2)])
        [(argv, env, home_empty, config_empty, distinct)] = self.runs
        self.assertEqual(argv[:4], [str(self.gh), 'attestation', 'verify', str(self.artifact)])
        self.assertEqual(argv[4], '--bundle')
        self.assertTrue(argv[5].endswith('.sigstore.json'))
        self.assertEqual(argv[6:], ['--custom-trusted-root', str(self.trusted), '--repo', 'camplight/nest',
                                    '--signer-workflow', 'camplight/nest/.github/workflows/native-host.yml',
                                    '--source-ref', 'refs/heads/main', '--source-digest', COMMIT,
                                    '--deny-self-hosted-runners'])
        self.assertNotIn('GH_TOKEN', env)
        self.assertNotIn('GITHUB_TOKEN', env)
        self.assertTrue(home_empty and config_empty and distinct)
        self.assertNotEqual(env['HOME'], '/root')
        self.assertFalse(Path(env['HOME']).exists(), 'verifier scratch must be removed')

    def test_verify_rejects_nonzero_gh(self):
        self.status = 1
        with self.assertRaisesRegex(ReleaseRejected, '^provenance$'):
            self.source().verify_provenance(release(), self.artifact)

        def broken(argv, env, timeout):
            raise TimeoutError('verifier hung')

        with self.assertRaisesRegex(ReleaseRejected, '^provenance$'):
            self.source(run=broken).verify_provenance(release(), self.artifact)

    def test_verify_rejects_missing_gh_or_root(self):
        missing = self.root / 'missing'
        for policy in (SourcePolicy('camplight/nest', self.policy.signer_workflow, missing, self.trusted),
                       SourcePolicy('camplight/nest', self.policy.signer_workflow, self.gh, missing),
                       SourcePolicy('camplight/nest', self.policy.signer_workflow, self.gh, self.root)):
            with self.subTest(policy=policy), self.assertRaisesRegex(ReleaseRejected, '^provenance$'):
                self.source(policy=policy).verify_provenance(release(), self.artifact)
        self.trusted.write_text('')
        with self.assertRaisesRegex(ReleaseRejected, '^provenance$'):
            self.source().verify_provenance(release(), self.artifact)
        self.assertEqual(self.runs, [])

    def test_verify_rejects_unsafe_gh_or_root(self):
        with self.assertRaisesRegex(ReleaseRejected, '^provenance$'):
            self.source(owner=os.geteuid() + 1).verify_provenance(release(), self.artifact)
        for path, mode in ((self.gh, 0o775), (self.gh, 0o757), (self.trusted, 0o620), (self.trusted, 0o602)):
            with self.subTest(path=path.name, mode=oct(mode)), self.assertRaisesRegex(ReleaseRejected, '^provenance$'):
                path.chmod(mode)
                try:
                    self.source().verify_provenance(release(), self.artifact)
                finally:
                    path.chmod(0o755 if path == self.gh else 0o600)
        self.assertEqual(self.runs, [])

    def test_source_spends_only_the_forward_budget(self):
        now = [1000.0]
        timeouts = []

        def fetch(url, dest, cap, timeout):
            timeouts.append(timeout)
            dest.write_bytes(b'x')

        def run(argv, env, timeout):
            timeouts.append(timeout)
            return 0

        # 650 s left in the forward budget: 50 s may be spent before the installer's 600 s.
        source = self.source(fetch=fetch, run=run, deadline=1650.0, clock=lambda: now[0])
        source.open_asset(release()).close()
        source.verify_provenance(release(), self.artifact)
        self.assertEqual(timeouts, [50.0, 50.0, 50.0])
        now[0] = 1050.0
        with self.assertRaisesRegex(ReleaseRejected, '^deadline$'):
            source.open_asset(release())
        with self.assertRaisesRegex(ReleaseRejected, '^deadline$'):
            source.verify_provenance(release(), self.artifact)
        self.assertEqual(len(timeouts), 3)

    def test_default_commands_are_https_only_and_offline(self):
        calls = []

        def capture(argv, **options):
            calls.append((argv, options))
            return subprocess.CompletedProcess(argv, 0)

        with patch('native_ops_source.subprocess.run', capture):
            curl_fetch(URL, self.root / 'out', 7, 30)
            self.assertEqual(offline_run(['/gh', 'attestation'], {'HOME': '/h'}, 9), 0)
        (curl, curl_options), (verify, verify_options) = calls
        self.assertEqual(curl[0], '/usr/bin/curl')
        self.assertEqual(curl[curl.index('--proto') + 1], '=https')
        self.assertEqual(curl[curl.index('--proto-redir') + 1], '=https')
        self.assertEqual(curl[curl.index('--max-filesize') + 1], '7')
        self.assertIn('--fail', curl)
        self.assertEqual(curl[-1], URL)
        self.assertNotIn('GH_TOKEN', curl_options['env'])
        self.assertEqual(verify, ['/usr/bin/unshare', '--net', '--', '/gh', 'attestation'])
        self.assertEqual((verify_options['env'], verify_options['timeout']), ({'HOME': '/h'}, 9))

    def test_verify_rejects_bundle_download_failure(self):
        def failed(url, dest, cap, timeout):
            raise OSError('404')

        def oversized(url, dest, cap, timeout):
            dest.write_bytes(b'x' * (cap + 1))

        for fetch in (failed, oversized):
            with self.subTest(fetch=fetch.__name__), self.assertRaisesRegex(ReleaseRejected, '^provenance$'):
                self.source(fetch=fetch).verify_provenance(release(), self.artifact)
        self.assertEqual(self.runs, [])

    def test_ancestor_true_only_for_ahead(self):
        self.assertTrue(self.source().is_ancestor(ACTIVE, COMMIT))
        self.assertEqual(self.queries[0][0], 'https://api.github.com/repos/camplight/nest/compare/'
                         f'{ACTIVE}...{COMMIT}?per_page=1')
        self.assertLessEqual(self.queries[0][1], 10)
        for status in ('behind', 'diverged', 'identical'):
            with self.subTest(status=status):
                self.compare = {'status': status}
                self.assertIs(self.source().is_ancestor(ACTIVE, COMMIT), False)

    def test_ancestor_unavailable_rejects(self):
        for compare in (OSError('rate limited'), ValueError('bad json'), {'message': 'Not Found'}, {'status': 1}):
            with self.subTest(compare=compare), self.assertRaisesRegex(ReleaseRejected, '^ancestry_unknown$'):
                self.compare = compare
                self.source().is_ancestor(ACTIVE, COMMIT)
        queried = len(self.queries)
        for active, target in (('../x', COMMIT), (ACTIVE, COMMIT + '?x')):
            with self.subTest(active=active), self.assertRaises(ReleaseRejected):
                self.source().is_ancestor(active, target)
        self.assertEqual(len(self.queries), queried)


class patch_environ:
    def __init__(self, **values):
        self.values = values

    def __enter__(self):
        self.saved = {key: os.environ.get(key) for key in self.values}
        os.environ.update(self.values)

    def __exit__(self, *_):
        for key, value in self.saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
