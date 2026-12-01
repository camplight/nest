import ast
from contextlib import redirect_stdout
import fcntl
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

from native_ops_policy import load_policy
from test_native_ops_policy import policy_values

REPO = Path(__file__).resolve().parents[2]
INSTALLER = REPO / 'deploy/devops/install-controller.sh'
REHEARSAL = REPO / 'deploy/native/rehearse-v2.py'
GUARDED = ('nest-api', 'nest-engine', 'nest-runner', 'nest-caddy', 'nest-livekit')
MODULES = ('native_ops_v2.py', 'native_ops_release.py', 'native_ops_job.py', 'native_ops_source.py',
           'native_ops_policy.py')
FAKE_GH = b'#!/bin/sh\necho fixture gh\n'
LOCK = 'opt/nest/operations/deployment.lock'


class InstallControllerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        self.root = self.tmp / 'host'
        self.root.mkdir()
        self.inputs = self.tmp / 'inputs'
        self.inputs.mkdir()
        self.policy = self.inputs / 'v2.json'
        self.policy.write_text(json.dumps(policy_values(target='production')))
        self.trusted = self.inputs / 'trusted_root.jsonl'
        self.trusted.write_text('{"mediaType": "application/vnd.dev.sigstore.trustedroot+json;version=0.1"}\n')
        self.gh = self.inputs / 'gh_2.103.2_linux_amd64.tar.gz'
        with tarfile.open(self.gh, 'w:gz') as archive:
            member = tarfile.TarInfo('gh_2.103.2_linux_amd64/bin/gh')
            member.size, member.mode = len(FAKE_GH), 0o755
            archive.addfile(member, io.BytesIO(FAKE_GH))
        # A checkout copy whose only change is the pinned digest of this fixture tarball.
        self.checkout = self.tmp / 'checkout'
        for part in ('deploy/devops', 'deploy/native'):
            shutil.copytree(REPO / part, self.checkout / part, ignore=shutil.ignore_patterns('__pycache__'))
        script = self.checkout / 'deploy/devops/install-controller.sh'
        text, count = re.subn(r'(?m)^GH_SHA256=[0-9a-f]{64}$',
                              'GH_SHA256=' + hashlib.sha256(self.gh.read_bytes()).hexdigest(), script.read_text())
        self.assertEqual(count, 1)
        script.write_text(text)
        self.stub = self.tmp / 'bin'
        self.stub.mkdir()
        self.log = self.tmp / 'systemctl.log'
        (self.stub / 'systemctl').write_text(f'#!/bin/sh\nprintf "%s\\n" "$*" >> "{self.log}"\n')
        (self.stub / 'systemctl').chmod(0o755)

    def install(self, script=None, *extra):
        return subprocess.run(['bash', str(script or self.checkout / 'deploy/devops/install-controller.sh'),
                               '--policy', str(self.policy), '--trusted-root', str(self.trusted),
                               '--gh-tarball', str(self.gh), '--root', str(self.root), *extra],
                              env={**os.environ, 'PATH': f'{self.stub}:{os.environ["PATH"]}'},
                              capture_output=True, text=True, timeout=30)

    def snapshot(self):
        """Every host file except the lock file and saved backups."""
        return {str(p.relative_to(self.root)): (p.read_bytes(), p.stat().st_mode & 0o7777)
                for p in self.root.rglob('*') if p.is_file()
                and not p.relative_to(self.root).as_posix().startswith(('opt/nest/backups/', LOCK))}

    def change_checkout(self):
        # A newer controller revision, so a restore is observable.
        module = self.checkout / 'deploy/devops/native_ops_job.py'
        module.write_text(module.read_text() + '# newer revision\n')

    def mode(self, relative):
        return (self.root / relative).stat().st_mode & 0o7777

    def test_installs_files_with_root_modes(self):
        result = self.install()
        self.assertEqual(result.returncode, 0, result.stderr)
        expected = {'usr/local/lib/nest-ops.py': (REPO / 'deploy/devops/nest-ops.py', 0o755),
                    'usr/local/lib/nest-ops/activation.py': (REPO / 'deploy/native/activation.py', 0o644),
                    'etc/systemd/system/nest-deploy-v2-reconcile.service':
                        (REPO / 'deploy/devops/nest-deploy-v2-reconcile.service', 0o644),
                    'etc/nest/ops/trusted_root.jsonl': (self.trusted, 0o600)}
        expected |= {f'usr/local/lib/nest-ops/{name}': (REPO / 'deploy/devops' / name, 0o644) for name in MODULES}
        expected |= {f'etc/systemd/system/{unit}.service.d/nest-activation.conf':
                     (REPO / 'deploy/native/activation-guard.conf', 0o644) for unit in GUARDED}
        for relative, (source, mode) in expected.items():
            with self.subTest(path=relative):
                self.assertEqual((self.root / relative).read_bytes(), source.read_bytes())
                self.assertEqual(self.mode(relative), mode)
                self.assertEqual((self.root / relative).stat().st_uid, os.geteuid())
        self.assertEqual((self.root / 'usr/local/lib/nest-ops/gh').read_bytes(), FAKE_GH)
        self.assertEqual(self.mode('usr/local/lib/nest-ops/gh'), 0o755)
        self.assertEqual(self.mode('usr/local/lib/nest-ops'), 0o755)
        self.assertEqual(self.mode('etc/nest/ops'), 0o700)
        self.assertEqual(self.mode('etc/nest/ops/v2.json'), 0o600)
        controller, source = load_policy(self.root / 'etc/nest/ops/v2.json', owner=os.geteuid())
        self.assertEqual(controller.target, 'production')
        self.assertEqual(str(source.gh_path), '/usr/local/lib/nest-ops/gh')
        self.assertEqual(str(source.trusted_root), '/etc/nest/ops/trusted_root.jsonl')
        leftovers = [p for p in self.root.rglob('*') if '.tmp' in p.name or p.name.startswith('.nest-install')]
        self.assertEqual(leftovers, [])
        # The release owns the watchdog script (install-host.sh installs and restores it).
        self.assertFalse((self.root / 'usr/local/lib/nest-watchdog.py').exists())
        self.assertIn('Skipping activation guard check under --root', result.stdout)

    def test_rejects_gh_tarball_with_wrong_sha256(self):
        result = self.install(INSTALLER)  # The real pin never matches this fixture tarball.
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('gh', result.stderr)
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertFalse(self.log.exists())
        for name, values in (('other gh', policy_values(gh_path='/usr/bin/gh')),
                             ('other root', policy_values(trusted_root='/tmp/root.jsonl')),
                             ('unknown key', policy_values(extra=1))):
            with self.subTest(policy=name):
                self.policy.write_text(json.dumps(values))
                self.assertNotEqual(self.install().returncode, 0)
                self.assertEqual(list(self.root.iterdir()), [])
        self.policy.write_text(json.dumps(policy_values()))
        for trusted in ('not json\n', '{"mediaType": "application/json"}\n', '[]\n', '',
                        '{"mediaType": "application/vnd.dev.sigstore.trustedroot+json;version=0.1"}\n{}\n'):
            with self.subTest(trusted=trusted):
                self.trusted.write_text(trusted)
                self.assertNotEqual(self.install().returncode, 0)
                self.assertEqual(list(self.root.iterdir()), [])
        self.assertFalse(self.log.exists())

    def test_only_daemon_reload_no_restart(self):
        result = self.install()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.log.exists(), 'systemctl must not run under --root')
        calls = re.findall(r'(?m)^would run: (.*)$', result.stdout)
        self.assertEqual(calls, ['/usr/bin/systemctl daemon-reload',
                                 '/usr/bin/systemctl enable nest-deploy-v2-reconcile.service'])
        script = INSTALLER.read_text()
        # One explicit binary, reached only through the helper, for reload and enable.
        self.assertEqual(re.findall(r'/usr/bin/systemctl \"\$@\"', script), ['/usr/bin/systemctl "$@"'])
        self.assertEqual(re.findall(r'(?<![\w/])systemctl(?![\w.-])', script), [])
        self.assertEqual(set(re.findall(r'\bsystemd_call\s+(\S+)', script)), {'daemon-reload', 'enable'})
        self.assertNotRegex(script, r'systemd_call\s+\S*(start|stop|restart|kill)|--now')

    def test_backs_up_previous_controller(self):
        self.assertEqual(self.install().returncode, 0)
        controller = self.root / 'usr/local/lib/nest-ops.py'
        controller.write_text('# previous controller\n')
        (self.root / 'usr/local/lib/nest-ops/native_ops_job.py').write_text('# previous job\n')
        self.assertEqual(self.install().returncode, 0)
        backups = sorted((self.root / 'opt/nest/backups').iterdir())
        self.assertEqual(len(backups), 2)
        self.assertTrue(all(re.fullmatch(r'controller-\d{8}T\d{6}Z(-\d+)?', b.name) for b in backups))
        latest = max(backups, key=lambda b: (len(b.name), b.name))
        self.assertEqual(latest.stat().st_mode & 0o777, 0o700)
        self.assertEqual((latest / 'usr/local/lib/nest-ops.py').read_text(), '# previous controller\n')
        self.assertEqual((latest / 'usr/local/lib/nest-ops/native_ops_job.py').read_text(), '# previous job\n')
        self.assertEqual((latest / 'etc/nest/ops/v2.json').stat().st_mode & 0o777, 0o600)
        manifest = (latest / 'installed.txt').read_text().splitlines()
        self.assertIn('/usr/local/lib/nest-ops.py', manifest)
        self.assertIn('/etc/nest/ops/v2.json', manifest)
        self.assertNotIn('/usr/local/lib/nest-watchdog.py', manifest)
        self.assertEqual(controller.read_bytes(), (REPO / 'deploy/devops/nest-ops.py').read_bytes())

    def test_refuses_while_deployment_lock_is_held(self):
        self.assertEqual(self.install().returncode, 0)
        before = self.snapshot()
        self.change_checkout()
        with (self.root / LOCK).open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            result = self.install()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('lock', result.stderr)
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(len(list((self.root / 'opt/nest/backups').iterdir())), 1)

    def test_refuses_while_recovery_gate_is_set(self):
        marker = self.root / 'var/lib/nest-watchdog/recovery-required'
        marker.parent.mkdir(parents=True)
        marker.touch()
        before = self.snapshot()
        result = self.install()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('recovery', result.stderr)
        self.assertEqual(self.snapshot(), before)
        self.assertFalse((self.root / 'opt/nest/backups').exists())

    def test_refusing_guard_aborts_and_restores(self):
        self.assertEqual(self.install().returncode, 0)
        before = self.snapshot()
        self.change_checkout()
        calls = self.tmp / 'guard.log'
        (self.checkout / 'deploy/native/activation.py').write_text(f'''import sys
with open({str(calls)!r}, 'a') as log:
    print(*sys.argv[1:], file=log)
sys.exit(1 if sys.argv[1:] == ['guard', 'nest-runner.service'] else 0)
''')
        result = self.install(None, '--check-guards')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('nest-runner.service', result.stderr)
        self.assertEqual(calls.read_text().splitlines(),
                         ['guard nest-api.service', 'guard nest-engine.service', 'guard nest-runner.service'])
        self.assertEqual(self.snapshot(), before)
        self.assertNotIn('would run', result.stdout)

    @unittest.skipIf(os.geteuid() == 0, 'root ignores directory permissions')
    def test_mid_install_failure_restores_previous_files(self):
        self.assertEqual(self.install().returncode, 0)
        before = self.snapshot()
        self.change_checkout()
        blocked = self.root / 'etc/systemd/system/nest-runner.service.d'
        blocked.chmod(0o555)  # Modules are already replaced when this guard drop-in fails.
        try:
            result = self.install()
        finally:
            blocked.chmod(0o755)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('restor', result.stderr)
        self.assertNotIn('incomplete', result.stderr)
        self.assertEqual(self.snapshot(), before)
        self.assertNotIn('would run', result.stdout)
        leftovers = [p for p in self.root.rglob('.nest-*')]
        self.assertEqual(leftovers, [])

    def test_installed_legacy_route_refuses_deploy_but_keeps_status_and_restart(self):
        self.assertEqual(self.install().returncode, 0)
        spec = importlib.util.spec_from_file_location('installed_ops', self.root / 'usr/local/lib/nest-ops.py')
        installed = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(installed)
        state = self.tmp / 'operations'
        state.mkdir()
        native = self.tmp / 'native.json'
        native.write_text('{}')
        calls = []
        with patch.multiple(installed, STATE=state, NATIVE_CONFIG=native, RUNNER_PAUSE=self.tmp / 'paused',
                            RECOVERY_GATE=self.tmp / 'gate', run=lambda *args, **_: calls.append(args)):
            with self.assertRaisesRegex(RuntimeError, 'Legacy native deployment is disabled'):
                installed.execute('a' * 32, 'deploy', 'b' * 40)
            self.assertEqual(json.loads((state / ('a' * 32 + '.json')).read_text())['state'], 'failed')
            self.assertEqual(calls, [])
            installed.execute('c' * 32, 'restart')
            self.assertEqual(json.loads((state / ('c' * 32 + '.json')).read_text())['state'], 'succeeded')
            self.assertIn(('systemctl', 'start', 'nest-engine', 'nest-api'), calls)
            (state / 'latest').write_text('c' * 32)
            out = io.StringIO()
            with patch.dict(os.environ, {'SSH_ORIGINAL_COMMAND': 'status'}), redirect_stdout(out):
                installed.main()
            self.assertEqual(json.loads(out.getvalue())['state'], 'succeeded')

    def test_rehearsal_setup_matches_installer(self):
        source = REHEARSAL.read_text()
        tree = ast.parse(source)
        setup = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'setup')
        body = ast.get_source_segment(source, setup)
        self.assertIn('install-controller.sh', body)
        for direct in ('native_ops_', 'activation-guard.conf', 'activation.py', 'daemon-reload', "'enable'"):
            with self.subTest(direct=direct):
                self.assertNotIn(direct, body)
        constants = {t.id: n.value for n in tree.body if isinstance(n, ast.Assign)
                     for t in n.targets if isinstance(t, ast.Name)}
        policy = ast.literal_eval(constants['REHEARSAL_POLICY'])
        self.assertEqual(policy['gh_path'], '/usr/local/lib/nest-ops/gh')
        self.assertEqual(policy['trusted_root'], '/etc/nest/ops/trusted_root.jsonl')
        version = re.search(r'(?m)^GH_VERSION=([0-9.]+)$', INSTALLER.read_text())[1]
        self.assertEqual(ast.literal_eval(constants['GH_TARBALL_URL']),
                         f'https://github.com/cli/cli/releases/download/v{version}/gh_{version}_linux_amd64.tar.gz')
