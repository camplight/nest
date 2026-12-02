import importlib.util
import json
import os
from pathlib import Path
import sqlite3
from contextlib import closing
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('ops', Path(__file__).with_name('nest-ops.py'))
ops = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ops)


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        for name, value in {'ROOT': root, 'STATE': root / 'operations',
                            'SOURCE': root / 'source', 'DATA': root / 'data', 'PRODUCT_DATA': root / 'product'}.items():
            p = patch.object(ops, name, value)
            p.start()
            self.addCleanup(p.stop)
            value.mkdir(exist_ok=True)
        p = patch.object(ops, 'HEALTH_CONFIG', root / 'missing-health.json')
        p.start()
        self.addCleanup(p.stop)
        (root / 'compose.override.yaml').write_text('services:\n  nest:\n    image: nest:previous\n')
        with closing(sqlite3.connect(str(ops.DATA / 'nest.sqlite'))) as db, db:
            db.execute('CREATE TABLE original (id INTEGER)')
        self.job = 'a' * 32
        self.sha = 'b' * 40

    def configure_health(self, demo='example-demo'):
        config = Path(self.tmp.name) / 'health.json'
        config.write_text(json.dumps({'origin': 'https://nest.example.com', 'demo': demo}))
        p = patch.object(ops, 'HEALTH_CONFIG', config)
        p.start()
        self.addCleanup(p.stop)

    def test_health_requires_anonymous_demo_denial(self):
        self.configure_health()
        demo = ops.DATA / 'demos/example-demo'
        demo.mkdir(parents=True)
        (demo / 'index.html').write_text('fixture')
        for status in ('200', '302', '404', '502'):
            with self.subTest(status=status), patch.object(ops, 'run', side_effect=lambda *args, **kwargs: 'true' if 'node' in args else status), patch.object(ops, 'restore_tools'):
                with self.assertRaisesRegex(RuntimeError, 'expected 401'):
                    ops.health()
        with patch.object(ops, 'run', side_effect=lambda *args, **kwargs: 'true' if 'node' in args else '401') as run, patch.object(ops, 'restore_tools'):
            ops.health()
        urls = [call.args[-1] for call in run.call_args_list if call.args[0] == 'curl']
        self.assertIn('https://nest.example.com/admin/', urls)
        self.assertIn('https://nest.example.com/demo/example-demo', urls)

    def test_old_image_health_remains_compatible_with_rollback(self):
        self.configure_health()
        demo = ops.DATA / 'demos/example-demo'
        demo.mkdir(parents=True)
        (demo / 'index.html').write_bytes(b'fixture')
        with patch.object(ops, 'run', return_value='false'), patch.object(ops, 'restore_tools'), patch.object(ops.subprocess, 'check_output', return_value=b'fixture') as fetch:
            ops.health()
        self.assertEqual(fetch.call_args.args[0][-1], 'https://nest.example.com/demo/example-demo')

    def test_health_without_config_checks_loopback_only(self):
        demo = ops.DATA / 'demos/example-demo'
        demo.mkdir(parents=True)
        (demo / 'index.html').write_text('fixture')
        with patch.object(ops, 'run', return_value='') as run, patch.object(ops, 'restore_tools'), patch.object(ops.subprocess, 'check_output') as fetch:
            ops.health()
        checks = [call.args for call in run.call_args_list if 'curl' in call.args]
        self.assertEqual([args[-1] for args in checks],
                         ['http://127.0.0.1:8787' + path for path in ('/health', '/api/branding', '/', '/admin/')])
        self.assertTrue(all(args[:3] == ('docker', 'exec', 'nest-nest-1') for args in checks))
        self.assertFalse(any('https://' in arg for call in run.call_args_list for arg in call.args))
        fetch.assert_not_called()

    def test_health_config_without_demo_skips_demo_check(self):
        self.configure_health(demo=None)
        (ops.DATA / 'demos/example-demo').mkdir(parents=True)
        (ops.DATA / 'demos/example-demo/index.html').write_text('fixture')
        with patch.object(ops, 'run', return_value='') as run, patch.object(ops, 'restore_tools'):
            ops.health()
        self.assertFalse(any('/demo/' in arg for call in run.call_args_list for arg in call.args))

    def test_invalid_health_config_fails_closed(self):
        config = Path(self.tmp.name) / 'health.json'
        for value in ({'origin': 'http://nest.example.com'}, {'origin': 'https://nest.example.com/path'},
                      {'origin': 'https://nest.example.com', 'demo': '../etc'}):
            config.write_text(json.dumps(value))
            with self.subTest(value=value), patch.object(ops, 'HEALTH_CONFIG', config), patch.object(ops, 'run', return_value=''), patch.object(ops, 'restore_tools'):
                with self.assertRaisesRegex(RuntimeError, 'Health config'):
                    ops.health()

    def test_non_main_commit_never_stops_service(self):
        with patch.object(ops, 'run', return_value='c' * 40 + '\n') as run:
            with self.assertRaisesRegex(RuntimeError, 'current .* main'):
                ops.execute(self.job, 'deploy', self.sha)
        self.assertFalse(any('stop' in call.args for call in run.call_args_list))
        self.assertEqual(json.loads((ops.STATE / (self.job + '.json')).read_text())['state'], 'failed')

    def test_failed_start_restores_previous_image_and_database(self):
        count = 0
        with closing(sqlite3.connect(str(ops.PRODUCT_DATA / 'nest.sqlite'))) as db, db:
            db.execute('CREATE TABLE branding (value TEXT)')
            db.execute("INSERT INTO branding VALUES ('Camplight')")

        def health():
            nonlocal count
            count += 1
            if count == 1:
                with closing(sqlite3.connect(str(ops.DATA / 'nest.sqlite'))) as db, db:
                    db.execute('CREATE TABLE new_migration (id INTEGER)')
                with closing(sqlite3.connect(str(ops.PRODUCT_DATA / 'nest.sqlite'))) as db, db:
                    db.execute("UPDATE branding SET value='Changed'")
                raise RuntimeError('New image failed health check')

        with patch.object(ops, 'run', return_value=self.sha + '\n'), patch.object(ops, 'health', side_effect=health):
            with self.assertRaisesRegex(RuntimeError, 'failed health'):
                ops.execute(self.job, 'deploy', self.sha)
        self.assertIn('nest:previous', (ops.ROOT / 'compose.override.yaml').read_text())
        with closing(sqlite3.connect(str(ops.DATA / 'nest.sqlite'))) as db, db:
            tables = db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        self.assertEqual(tables, [('original',)])
        with closing(sqlite3.connect(str(ops.PRODUCT_DATA / 'nest.sqlite'))) as db, db:
            self.assertEqual(db.execute('SELECT value FROM branding').fetchone(), ('Camplight',))
        record = json.loads((ops.STATE / (self.job + '.json')).read_text())
        self.assertEqual(record['rollback'], 'succeeded')
        self.assertEqual(count, 2)

    def test_deploy_snapshots_context_files_with_the_product_database(self):
        with closing(sqlite3.connect(str(ops.PRODUCT_DATA / 'nest.sqlite'))) as db, db:
            db.execute('CREATE TABLE product_canvas_context_files (storage_key TEXT)')
        files = ops.PRODUCT_DATA / 'context-files'
        files.mkdir()
        (files / 'key-1').write_bytes(b'context file')
        with patch.object(ops, 'run', return_value=self.sha + '\n'), patch.object(ops, 'health'):
            ops.execute(self.job, 'deploy', self.sha)
        backup = ops.ROOT / 'backups' / ('ops-' + self.job)
        self.assertTrue((backup / 'product.sqlite').exists())
        self.assertEqual((backup / 'context-files' / 'key-1').read_bytes(), b'context file')

    def test_failed_start_restores_context_files_with_the_product_database(self):
        with closing(sqlite3.connect(str(ops.PRODUCT_DATA / 'nest.sqlite'))) as db, db:
            db.execute('CREATE TABLE product_canvas_context_files (storage_key TEXT)')
        files = ops.PRODUCT_DATA / 'context-files'
        files.mkdir()
        (files / 'key-1').write_bytes(b'context file')
        count = 0

        def health():
            nonlocal count
            count += 1
            if count == 1:
                (files / 'key-1').unlink()
                (files / 'key-2').write_bytes(b'written by the failed image')
                raise RuntimeError('New image failed health check')

        with patch.object(ops, 'run', return_value=self.sha + '\n'), patch.object(ops, 'health', side_effect=health):
            with self.assertRaisesRegex(RuntimeError, 'failed health'):
                ops.execute(self.job, 'deploy', self.sha)
        self.assertEqual(sorted(p.name for p in files.iterdir()), ['key-1'])
        self.assertEqual((files / 'key-1').read_bytes(), b'context file')
        self.assertEqual(json.loads((ops.STATE / (self.job + '.json')).read_text())['rollback'], 'succeeded')

    def test_deploy_without_context_files_snapshots_none(self):
        with patch.object(ops, 'run', return_value=self.sha + '\n'), patch.object(ops, 'health'):
            ops.execute(self.job, 'deploy', self.sha)
        self.assertFalse((ops.ROOT / 'backups' / ('ops-' + self.job) / 'context-files').exists())

    def test_forced_endpoint_rejects_shell_and_internal_run(self):
        for command in ('sh', 'deploy main', 'restart; id', 'run abc restart', 'logs ../../etc/passwd'):
            with self.subTest(command=command), patch.dict(os.environ, {'SSH_ORIGINAL_COMMAND': command}), patch.object(ops, 'run') as run:
                with self.assertRaises(ValueError):
                    ops.main()
                run.assert_not_called()



class NativeDeploymentTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        for name, value in {'STATE': root, 'SOURCE': root / 'source', 'NATIVE_CONFIG': root / 'native.json', 'RUNNER_PAUSE': root / 'runner-paused', 'RECOVERY_GATE': root / 'recovery-required'}.items():
            p = patch.object(ops, name, value)
            p.start()
            self.addCleanup(p.stop)
        ops.SOURCE.mkdir()
        ops.NATIVE_CONFIG.write_text('{"domain":"nest.example.com"}')
        self.job = 'c' * 32

    def test_native_restart_uses_host_services_without_docker_or_database_reads(self):
        with patch.object(ops, 'run') as command:
            ops.execute(self.job, 'restart')
        args = [call.args for call in command.call_args_list]
        self.assertEqual(args[0], ('systemctl', 'stop', 'nest-runner', 'nest-api', 'nest-engine'))
        self.assertFalse(any('docker' in row for row in args))
        self.assertIn(('systemctl', 'start', 'nest-runner'), args)
        self.assertEqual(json.loads((ops.STATE / (self.job + '.json')).read_text())['state'], 'succeeded')

    def test_native_restart_preserves_an_operator_execution_pause(self):
        ops.RUNNER_PAUSE.touch()
        with patch.object(ops, 'run') as command:
            ops.execute(self.job, 'restart')
        args = [call.args for call in command.call_args_list]
        self.assertIn(('systemctl', 'start', 'nest-engine', 'nest-api'), args)
        self.assertNotIn(('systemctl', 'start', 'nest-runner'), args)
        self.assertTrue(ops.RUNNER_PAUSE.exists())

    def test_legacy_native_deploy_never_executes_checkout_or_mutates_services(self):
        with patch.object(ops, 'run') as command, patch.object(ops.subprocess, 'run') as child:
            with self.assertRaisesRegex(RuntimeError, 'Legacy native deployment is disabled'):
                ops.execute(self.job, 'deploy', 'b' * 40)
        command.assert_not_called()
        child.assert_not_called()

    def test_native_restart_respects_recovery_gate(self):
        ops.RECOVERY_GATE.touch()
        with patch.object(ops, 'run') as command:
            ops.execute(self.job, 'restart')
        command.assert_not_called()
        self.assertEqual(json.loads((ops.STATE / (self.job + '.json')).read_text())['state'], 'failed')

    def test_native_restart_respects_same_mutation_lock_as_docker_and_installer(self):
        import fcntl
        with (ops.STATE / 'deployment.lock').open('w') as lock, patch.object(ops, 'run') as command:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            ops.execute(self.job, 'restart')
        command.assert_not_called()
        self.assertEqual(json.loads((ops.STATE / (self.job + '.json')).read_text())['state'], 'failed')

if __name__ == '__main__':
    unittest.main()
