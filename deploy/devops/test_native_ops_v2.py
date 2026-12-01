from contextlib import redirect_stderr
import importlib.util
import io
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from native_ops_policy import load_policy
from native_ops_v2 import ControllerPolicy, Ledger, ProtocolError, handle
from test_native_ops_policy import policy_values, write_policy

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('nest_ops_entrypoint', HERE / 'nest-ops.py')
ops = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ops)


def request(digest='b' * 64):
    return dict(protocol=2, action='deploy', target='test', request_id='100:200',
                repository_id='100', run_id='200', actor='operator', actor_id='300',
                workflow_ref='example/ops/.github/workflows/deploy.yml@refs/heads/main',
                workflow_sha='c' * 40, release=dict(repository='example/nest', commit='a' * 40,
                    tag='native-' + 'a' * 40, asset='nest-host-linux-x64.tar.gz', sha256=digest))


class ProtocolTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'ledger.sqlite'
        self.ledger = Ledger(self.path)
        self.policy = ControllerPolicy('test', '100', request()['workflow_ref'], 'example/nest')
        self.enqueued = []

    def call(self, command, payload=None, enqueue=True):
        return handle(command, io.BytesIO(payload or b''), self.policy, self.ledger,
                      self.enqueued.append if enqueue else None)

    def test_protocol_is_bounded(self):
        self.assertEqual(self.call('v2 capabilities'), dict(protocol=2, target='test',
            platform='linux-x64', max_job_seconds=1800,
            features=['verified_digest', 'durable_dedup', 'status_by_request_id']))
        for payload in (b' ' * 8193, b'\xff', b'{"protocol":2,"protocol":2}', b'[' * 8192):
            with self.subTest(prefix=payload[:25]), self.assertRaises(ProtocolError):
                self.call('v2 submit', payload)
        for command in ('restart', 'logs', 'v2 run', 'deploy ' + 'a' * 40,
                        'v2 status ../private', 'v2 status 100:200\n'):
            with self.subTest(command=command), self.assertRaises(ProtocolError):
                self.call(command)
        self.assertEqual(self.enqueued, [])

    def test_caller_policy_and_missing_backend(self):
        for overrides in (dict(target='other'), dict(request_id='100:201'), dict(repository_id='101'),
                          dict(workflow_ref='elsewhere'), dict(run_attempt='2'), dict(protocol=2.0)):
            with self.subTest(overrides=overrides), self.assertRaises(ProtocolError):
                self.call('v2 submit', json.dumps(request() | overrides).encode())
        self.assertEqual(self.call('v2 status 100:200'), {'protocol': 2, 'request_id': '100:200', 'state': 'not_found'})
        with self.assertRaises(ProtocolError):
            self.call('v2 status 101:200')
        self.assertEqual(self.call('v2 capabilities', enqueue=False)['features'], [])
        with self.assertRaises(ProtocolError):
            self.call('v2 submit', json.dumps(request()).encode(), enqueue=False)
        self.assertEqual(self.enqueued, [])

    def test_actor_accepts_users_and_github_app_bots_only(self):
        # A GitHub App dispatch (System's route) runs as "<app-slug>[bot]".
        for number, actor in enumerate(('operator', 'camplight-nest[bot]'), start=1):
            payload = request() | dict(actor=actor, run_id=str(200 + number), request_id=f'100:{200 + number}')
            with self.subTest(actor=actor):
                self.assertEqual(self.call('v2 submit', json.dumps(payload).encode())['state'], 'queued')
        for actor in ('', 'bad actor', 'x[bot]x', '[bot]', 'a' * 101, 'name[bot][bot]', 'name\n'):
            payload = request() | dict(actor=actor, run_id='299', request_id='100:299')
            with self.subTest(actor=actor), self.assertRaises(ProtocolError):
                self.call('v2 submit', json.dumps(payload).encode())
        self.assertEqual(len(self.enqueued), 2)

    def test_duplicate_or_conflicting_submit(self):
        raw = json.dumps(request()).encode()
        with ThreadPoolExecutor(max_workers=2) as pool:
            first, second = pool.map(lambda _: self.call('v2 submit', raw), range(2))
        self.assertEqual(first, second)
        self.assertEqual(first['state'], 'queued')
        self.assertEqual(self.enqueued, [first['operation_id']])
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        self.ledger = Ledger(self.path)
        self.assertEqual(self.call('v2 status 100:200'), first)
        self.assertNotIn('actor', first)
        self.assertNotIn('workflow_ref', first)
        with self.assertRaises(ProtocolError):
            self.call('v2 submit', json.dumps(request('a' * 64)).encode())
        self.assertEqual(self.call('v2 status 100:200'), first)
        self.assertEqual(self.enqueued, [first['operation_id']])

    def test_failed_enqueue_records_a_sanitized_non_retryable_outcome(self):
        raw = json.dumps(request()).encode()

        def failed_enqueue(operation_id):
            self.enqueued.append(operation_id)
            raise OSError('private scheduler diagnostics')

        failed = handle('v2 submit', io.BytesIO(raw), self.policy, self.ledger, failed_enqueue)
        self.assertEqual(failed['state'], 'rejected')
        self.assertEqual(failed['reason_code'], 'schedule_failed')
        self.assertEqual(failed['phase'], 'complete')
        self.assertNotIn('private scheduler diagnostics', json.dumps(failed))
        self.ledger = Ledger(self.path)
        self.assertEqual(self.call('v2 status 100:200'), failed)
        self.assertEqual(self.call('v2 submit', raw), failed)
        self.assertIsNone(self.ledger.claim(failed['operation_id']))
        self.assertEqual(self.enqueued, [failed['operation_id']])


class SshBindingTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.policy = self.root / 'v2.json'
        self.ledger = self.root / 'operations' / 'v2.sqlite'
        self.scheduled = []

    def serve(self, command, payload=b'', with_policy=True):
        if with_policy:
            write_policy(self.policy, policy_values(target='test'))
        stdout, stderr = io.StringIO(), io.StringIO()
        with redirect_stderr(stderr):
            code = ops.serve_v2({'SSH_ORIGINAL_COMMAND': command}, io.BytesIO(payload), stdout,
                                policy_path=self.policy, schedule=self.scheduled.append,
                                ledger_path=self.ledger, lib=HERE,
                                load=lambda path: load_policy(path, owner=os.geteuid()))
        return code, stdout.getvalue(), stderr.getvalue()

    def assertRejected(self, result):
        code, stdout, stderr = result
        self.assertEqual(code, 1)
        self.assertEqual(stdout, '')
        self.assertEqual(stderr, 'Nest deployment request rejected\n')

    def test_v2_ssh_without_policy_rejects(self):
        for command in ('v2 capabilities', 'v2 submit', 'deploy ' + 'a' * 40, 'status'):
            with self.subTest(command=command):
                self.assertRejected(self.serve(command, json.dumps(request()).encode(), with_policy=False))
        write_policy(self.policy, policy_values(target='test'), mode=0o644)
        self.assertRejected(self.serve('v2 capabilities', with_policy=False))
        self.assertEqual(self.scheduled, [])
        self.assertFalse(self.ledger.exists())
        # The installed entry point never falls through to legacy commands.
        for command in ('deploy ' + 'a' * 40, 'v2 submit', 'v2 capabilities'):
            with self.subTest(entrypoint=command):
                result = subprocess.run([sys.executable, str(HERE / 'nest-ops.py'), 'v2-ssh'], input=b'',
                    env={**os.environ, 'SSH_ORIGINAL_COMMAND': command}, capture_output=True, timeout=5)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, b'')
                self.assertEqual(result.stderr, b'Nest deployment request rejected\n')

    def test_v2_ssh_capabilities_with_policy(self):
        code, stdout, _ = self.serve('v2 capabilities')
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(stdout), dict(protocol=2, target='test', platform='linux-x64',
            max_job_seconds=1800, features=['verified_digest', 'durable_dedup', 'status_by_request_id']))
        self.assertEqual(stdout.count('\n'), 1)

    def test_v2_ssh_legacy_deploy_text_rejected(self):
        for command in ('deploy ' + 'a' * 40, 'restart', 'status', 'logs', 'v2 status ../x', ''):
            with self.subTest(command=command):
                self.assertRejected(self.serve(command))
        self.assertRejected(self.serve('v2 submit', json.dumps(request() | {'target': 'other'}).encode()))
        self.assertEqual(self.scheduled, [])

    def test_v2_ssh_submit_schedules_once(self):
        payload = json.dumps(request()).encode()
        first = self.serve('v2 submit', payload)
        second = self.serve('v2 submit', payload)
        self.assertEqual(first, second)
        record = json.loads(first[1])
        self.assertEqual((first[0], record['state']), (0, 'queued'))
        self.assertEqual(self.scheduled, [record['operation_id']])
        code, stdout, _ = self.serve('v2 status 100:200')
        self.assertEqual((code, json.loads(stdout)), (0, record))
        self.assertRejected(self.serve('v2 submit', json.dumps(request('a' * 64)).encode()))
        self.assertEqual(self.scheduled, [record['operation_id']])

    def test_v2_ssh_broken_pipe_exits_nonzero(self):
        write_policy(self.policy, policy_values(target='test'))

        class Closed(io.StringIO):
            def write(self, _):
                raise BrokenPipeError('client went away')

        stderr = io.StringIO()
        with redirect_stderr(stderr):
            code = ops.serve_v2({'SSH_ORIGINAL_COMMAND': 'v2 capabilities'}, io.BytesIO(), Closed(),
                                policy_path=self.policy, schedule=self.scheduled.append, ledger_path=self.ledger,
                                lib=HERE, load=lambda path: load_policy(path, owner=os.geteuid()))
        self.assertEqual((code, stderr.getvalue()), (1, 'Nest deployment request rejected\n'))

    def test_v2_ssh_works_under_isolated_python(self):
        # authorized_keys runs `/usr/bin/python3 -I /usr/local/lib/nest-ops.py v2-ssh`:
        # no script directory on sys.path, so serve_v2 must add the module directory itself.
        write_policy(self.policy, policy_values(target='test'))
        script = '''
import importlib.util, io, os, sys
from pathlib import Path
here, policy, ledger = map(Path, sys.argv[1:4])
assert str(here) not in sys.path
spec = importlib.util.spec_from_file_location('installed', here / 'nest-ops.py')
ops = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ops)
load = lambda path: __import__('native_ops_policy').load_policy(path, owner=os.geteuid())
sys.exit(ops.serve_v2({'SSH_ORIGINAL_COMMAND': 'v2 capabilities'}, io.BytesIO(), sys.stdout,
                      policy_path=policy, schedule=print, ledger_path=ledger, lib=here, load=load))
'''
        result = subprocess.run([sys.executable, '-I', '-c', script, str(HERE), str(self.policy), str(self.ledger)],
                                capture_output=True, text=True, timeout=10, cwd=self.root)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['target'], 'test')
