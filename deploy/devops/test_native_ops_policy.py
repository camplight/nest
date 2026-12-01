import json
import os
from pathlib import Path
import tempfile
import unittest

from native_ops_policy import POLICY_PATH, PolicyError, load_policy
from native_ops_source import SourcePolicy
from native_ops_v2 import ControllerPolicy

WORKFLOW = 'example/ops/.github/workflows/deploy.yml@refs/heads/main'


def policy_values(**overrides):
    return dict(target='test', repository_id='100', workflow_ref=WORKFLOW, publisher='example/nest',
                gh_path='/usr/local/lib/nest-ops/gh', trusted_root='/etc/nest/ops/trusted_root.jsonl') | overrides


def write_policy(path: Path, values=None, mode=0o600) -> Path:
    path.write_text(json.dumps(policy_values() if values is None else values))
    path.chmod(mode)
    return path


class PolicyTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'v2.json'
        self.owner = os.geteuid()

    def test_policy_absent_disables_v2(self):
        self.assertEqual(POLICY_PATH, Path('/etc/nest/ops/v2.json'))
        self.assertIsNone(load_policy(self.path, owner=self.owner))
        write_policy(self.path)
        controller, source = load_policy(self.path, owner=self.owner)
        self.assertEqual(controller, ControllerPolicy('test', '100', WORKFLOW, 'example/nest'))
        self.assertEqual(source, SourcePolicy('example/nest', 'example/nest/.github/workflows/native-host.yml',
                                              Path('/usr/local/lib/nest-ops/gh'),
                                              Path('/etc/nest/ops/trusted_root.jsonl')))

    def test_policy_rejects_non_root_or_group_readable(self):
        write_policy(self.path)
        if self.owner != 0:
            with self.assertRaises(PolicyError):
                load_policy(self.path)  # Owned by the test user, not root.
        for mode in (0o640, 0o604, 0o644, 0o400, 0o700):
            with self.subTest(mode=oct(mode)), self.assertRaises(PolicyError):
                self.path.chmod(mode)
                load_policy(self.path, owner=self.owner)
        self.path.chmod(0o600)
        link = self.path.with_name('link.json')
        link.symlink_to(self.path)
        with self.assertRaises(PolicyError):
            load_policy(link, owner=self.owner)
        directory = self.path.with_name('directory.json')
        directory.mkdir(mode=0o600)
        with self.assertRaises(PolicyError):
            load_policy(directory, owner=self.owner)

    def test_policy_rejects_unknown_key(self):
        cases = [policy_values(extra=True), {k: v for k, v in policy_values().items() if k != 'trusted_root'},
                 policy_values(target=''), policy_values(target='Prod uction'), policy_values(repository_id='0'),
                 policy_values(repository_id=100), policy_values(workflow_ref='deploy.yml'),
                 policy_values(publisher='camplight'), policy_values(gh_path='gh'),
                 policy_values(gh_path='/usr/bin/gh'), policy_values(trusted_root='/etc/nest/ops/other.jsonl'),
                 policy_values(trusted_root='/etc/nest/../tmp/root.jsonl'), policy_values(gh_path=['/bin/gh']),
                 ['not', 'an', 'object']]
        for values in cases:
            with self.subTest(values=values), self.assertRaises(PolicyError):
                load_policy(write_policy(self.path, values), owner=self.owner)
        self.path.write_text('{"target": "a", "target": "b"}')
        with self.assertRaises(PolicyError):
            load_policy(self.path, owner=self.owner)
        self.path.write_text('{')
        with self.assertRaises(PolicyError):
            load_policy(self.path, owner=self.owner)
