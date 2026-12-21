import fcntl
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('watchdog', Path(__file__).with_name('nest-watchdog.py'))
watchdog = importlib.util.module_from_spec(spec)
spec.loader.exec_module(watchdog)


def observed(health='unhealthy', status='running', started='boot-1'):
    return {'status': status, 'startedAt': started, 'health': health, 'oomKilled': False}


class WatchdogTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.state = self.root / 'state/state.json'
        self.lock = self.root / 'operations/deployment.lock'
        for name, value in [('STATE', self.state), ('DEPLOY_LOCK', self.lock),
                            ('NATIVE_CONFIG', self.root / 'absent-native.json')]:
            p = patch.object(watchdog, name, value)
            p.start()
            self.addCleanup(p.stop)

    def test_incomplete_database_restore_blocks_automatic_restart(self):
        self.state.parent.mkdir()
        (self.state.parent / 'recovery-required').touch()
        with patch.object(watchdog, 'inspect') as inspect, patch.object(watchdog, 'run') as run:
            watchdog.recover()
        inspect.assert_not_called()
        run.assert_not_called()

    def test_requires_three_consecutive_known_unhealthy_checks(self):
        state = {}
        for now in [100, 160]:
            state, action = watchdog.evaluate(state, observed(), now)
            self.assertEqual(action, 'observe')
        state, action = watchdog.evaluate(state, observed(), 220)
        self.assertEqual(action, 'restart')
        self.assertEqual(state['lastRestartAt'], 220)
        self.assertEqual(state['failures'], 0)

    def test_healthy_starting_stopped_and_recreated_reset_failure_streak(self):
        for value in [observed('healthy'), observed('starting'), observed(status='exited'),
                      observed(health=None), observed(started='boot-2')]:
            with self.subTest(value=value):
                state, action = watchdog.evaluate({'startedAt': 'boot-1', 'failures': 2}, value, 200)
                self.assertEqual(action, 'observe')
                self.assertLess(state['failures'], 3)

    def test_cooldown_survives_container_restart_and_eventually_expires(self):
        state = {'startedAt': 'boot-1', 'failures': 2, 'lastRestartAt': 100}
        state, action = watchdog.evaluate(state, observed(), 200)
        self.assertEqual(action, 'cooldown')
        state, _ = watchdog.evaluate(state, observed(started='boot-2'), 250)
        self.assertEqual(state['lastRestartAt'], 100)
        for now in [310, 370]:
            state, action = watchdog.evaluate(state, observed(started='boot-2'), now)
        self.assertEqual(action, 'cooldown')
        state, action = watchdog.evaluate(state, observed(started='boot-2'), 3700)
        self.assertEqual(action, 'restart')

    def test_deployment_lock_prevents_inspection_and_restart(self):
        self.lock.parent.mkdir()
        with self.lock.open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with patch.object(watchdog, 'run') as run:
                watchdog.recover()
                run.assert_not_called()
        self.assertFalse(self.state.exists())

    def test_docker_failure_resets_streak_and_never_restarts(self):
        self.state.parent.mkdir()
        self.state.write_text(json.dumps({'startedAt': 'boot-1', 'failures': 2}))
        with patch.object(watchdog, 'run', side_effect=subprocess.TimeoutExpired('docker', 15)) as run:
            watchdog.recover()
        self.assertEqual(run.call_count, 1)
        self.assertEqual(json.loads(self.state.read_text())['failures'], 0)

    def test_corrupt_state_fails_closed_instead_of_disabling_cooldown(self):
        self.state.parent.mkdir()
        for value in ['broken', '[]', '{"lastRestartAt":"bad"}', '{"failures":-1}']:
            self.state.write_text(value)
            with patch.object(watchdog, 'run') as run:
                watchdog.recover()
                run.assert_not_called()

    def test_restart_is_fixed_command_and_failure_cannot_trigger_restart_loop(self):
        self.state.parent.mkdir()
        self.state.write_text(json.dumps({'startedAt': 'boot-1', 'failures': 2}))
        raw = json.dumps({'Status': 'running', 'StartedAt': 'boot-1',
                          'Health': {'Status': 'unhealthy'}, 'OOMKilled': False})
        with patch.object(watchdog.time, 'time', return_value=1000), patch.object(
            watchdog, 'run', side_effect=[raw, '20% 1GiB / 1.5GiB 100', subprocess.TimeoutExpired('restart', 90)]
        ) as run:
            with self.assertRaises(subprocess.TimeoutExpired):
                watchdog.recover()
        self.assertEqual(run.call_args.args, ('docker', 'restart', '--time', '30', 'nest-nest-1'))
        self.assertEqual(json.loads(self.state.read_text())['lastRestartAt'], 1000)
        with patch.object(watchdog.time, 'time', return_value=1100), patch.object(watchdog, 'run', return_value=raw) as run:
            watchdog.recover()
            self.assertEqual(run.call_count, 1)
        self.assertEqual(self.state.stat().st_mode & 0o777, 0o600)

    def test_invalid_inspection_is_not_a_reason_to_restart(self):
        for raw in ['[]', '{}', 'broken']:
            with patch.object(watchdog, 'run', return_value=raw) as run:
                watchdog.recover()
                self.assertEqual(run.call_count, 1)



class NativeWatchdogTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.pause = Path(self.tmp.name) / 'runner-paused'
        for name, value in [('PUBLIC_STATUS', Path(self.tmp.name) / 'public.json'),
                            ('SLICE_CGROUP', Path(self.tmp.name) / 'cgroup')]:
            patcher = patch.object(watchdog, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = patch.object(watchdog, 'RUNNER_PAUSE', self.pause)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_healthy_native_services_use_http_and_systemd_metadata_only(self):
        from contextlib import nullcontext
        from types import SimpleNamespace
        with patch.object(watchdog, 'run', return_value='ActiveState=active\nActiveEnterTimestampMonotonic=123\n') as command, patch.object(watchdog.urllib.request, 'urlopen', side_effect=lambda *a, **k: nullcontext(SimpleNamespace(status=200))):
            result = watchdog.inspect_native()
        self.assertEqual(result['health'], 'healthy')
        self.assertTrue(all(c.args[0] == 'systemctl' for c in command.call_args_list))

    def test_manual_stop_does_not_trigger_health_restart(self):
        with patch.object(watchdog, 'run', return_value='ActiveState=inactive\nActiveEnterTimestampMonotonic=123\n'):
            result = watchdog.inspect_native()
        state, action = watchdog.evaluate({'failures': 2}, result, 10000)
        self.assertEqual(action, 'observe')
        self.assertEqual(state['failures'], 0)

    def test_paused_runner_keeps_healthy_apis_under_observation(self):
        from contextlib import nullcontext
        from types import SimpleNamespace
        self.pause.touch()
        with patch.object(watchdog, 'run', return_value='ActiveState=active\nActiveEnterTimestampMonotonic=123\n') as command, patch.object(watchdog.urllib.request, 'urlopen', side_effect=lambda *a, **k: nullcontext(SimpleNamespace(status=200))):
            result = watchdog.inspect_native()
        self.assertEqual(result['health'], 'healthy')
        self.assertEqual([call.args[2] for call in command.call_args_list], ['nest-api', 'nest-engine'])

    def test_failed_api_is_unhealthy_during_an_execution_pause(self):
        from contextlib import nullcontext
        from types import SimpleNamespace
        self.pause.touch()
        def inspect_unit(*args):
            return 'ActiveState=' + ('failed' if args[2] == 'nest-engine' else 'active') + '\nActiveEnterTimestampMonotonic=123\n'
        with patch.object(watchdog, 'run', side_effect=inspect_unit), patch.object(watchdog.urllib.request, 'urlopen', side_effect=lambda *a, **k: nullcontext(SimpleNamespace(status=200))):
            result = watchdog.inspect_native()
        self.assertEqual(result['health'], 'unhealthy')
        _, action = watchdog.evaluate({'startedAt': result['startedAt'], 'failures': 2}, result, 10000)
        self.assertEqual(action, 'restart')

    def test_api_recovery_never_resumes_a_paused_runner(self):
        self.pause.touch()
        root = Path(self.tmp.name)
        state = root / 'state.json'
        state.write_text(json.dumps({'startedAt': 'boot-1', 'failures': 2}))
        native = root / 'native.json'
        native.write_text('{}')
        with patch.object(watchdog, 'STATE', state), patch.object(watchdog, 'DEPLOY_LOCK', root / 'lock'), patch.object(watchdog, 'NATIVE_CONFIG', native), patch.object(watchdog, 'inspect', return_value=observed()), patch.object(watchdog, 'run') as command:
            watchdog.recover()
        starts = [call.args for call in command.call_args_list if call.args[:2] == ('systemctl', 'start')]
        self.assertEqual(starts, [('systemctl', 'start', 'nest-engine', 'nest-api')])
        self.assertTrue(self.pause.exists())

    def test_native_failure_recovers_host_units_without_docker(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            state = root / 'state.json'
            state.write_text(json.dumps({'startedAt': 'boot-1', 'failures': 2}))
            marker = root / 'native.json'
            marker.write_text('{}')
            with patch.object(watchdog, 'STATE', state), patch.object(watchdog, 'DEPLOY_LOCK', root / 'lock'), patch.object(watchdog, 'NATIVE_CONFIG', marker), patch.object(watchdog, 'inspect', return_value=observed()), patch.object(watchdog, 'run') as command:
                watchdog.recover()
            self.assertEqual(command.call_args_list[0].args[:2], ('systemctl', 'stop'))
            self.assertTrue(all('docker' not in c.args for c in command.call_args_list))
            self.assertIn('lastRestartAt', json.loads(state.read_text()))


class NativeDiagnosticsTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.state = self.root / 'state.json'
        self.public = self.root / 'public/status.json'
        self.public.parent.mkdir(mode=0o755)
        self.cgroup = self.root / 'cgroup'
        self.cgroup.mkdir()
        native = self.root / 'native.json'
        native.touch()
        for name, value in [('STATE', self.state), ('PUBLIC_STATUS', self.public),
                            ('SLICE_CGROUP', self.cgroup), ('NATIVE_CONFIG', native),
                            ('RUNNER_PAUSE', self.root / 'paused'),
                            ('DEPLOY_LOCK', self.root / 'lock')]:
            patcher = patch.object(watchdog, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def write_memory(self, current='900', maximum='1000'):
        for key, value in [('current', current), ('max', maximum), ('peak', '1001'), ('high', 'max')]:
            (self.cgroup / f'memory.{key}').write_text(value)
        (self.cgroup / 'memory.events').write_text('max 12\noom 3\noom_kill 1\n')

    def test_current_memory_warns_without_treating_peak_as_current_pressure(self):
        self.write_memory()
        memory = watchdog.native_memory()
        self.assertTrue(memory['nearLimit'])
        self.assertIsNone(memory['high'])
        self.assertEqual(memory['events'], {'max': 12, 'oom': 3, 'oom_kill': 1})
        self.write_memory(current='899')
        self.assertFalse(watchdog.native_memory()['nearLimit'])
        self.write_memory(maximum='max')
        self.assertFalse(watchdog.native_memory()['nearLimit'])

    def test_missing_cgroup_metrics_are_unknown_not_zero_or_unhealthy(self):
        memory = watchdog.native_memory()
        self.assertIsNone(memory['current'])
        self.assertEqual(memory['events'], {})
        self.assertFalse(memory['nearLimit'])

    def test_healthy_near_limit_logs_warning_without_restart(self):
        self.write_memory()
        with patch.object(watchdog, 'inspect', return_value=observed('healthy')), patch.object(watchdog, 'run') as command, patch('builtins.print') as output:
            watchdog.recover()
        command.assert_not_called()
        self.assertTrue(any('watchdog.memory.near_limit' in str(call) for call in output.call_args_list))
        report = json.loads(self.public.read_text())
        self.assertEqual(report['action'], 'observe')
        self.assertNotIn('lastRestart', report)

    def test_restart_request_precedes_stop_and_result_survives_later_observation(self):
        self.state.write_text(json.dumps({'startedAt': 'boot-1', 'failures': 2, 'private': 'not-public'}))
        def command(*args, **kwargs):
            report = json.loads(self.public.read_text())
            self.assertEqual(report['lastRestart']['outcome'], 'requested')
            self.assertEqual(report['lastRestart']['reason'], 'watchdog_unhealthy')
        with patch.object(watchdog, 'inspect', return_value=observed()), patch.object(watchdog, 'run', side_effect=command):
            watchdog.recover()
        restart = json.loads(self.public.read_text())['lastRestart']
        self.assertEqual(restart['outcome'], 'commands_completed')
        with patch.object(watchdog, 'inspect', return_value=observed('healthy', started='boot-2')), patch.object(watchdog, 'run') as run:
            watchdog.recover()
        run.assert_not_called()
        self.assertEqual(json.loads(self.public.read_text())['lastRestart'], restart)
        self.assertNotIn('not-public', self.public.read_text())
        self.assertEqual(self.public.stat().st_mode & 0o777, 0o644)
        self.assertEqual(self.state.stat().st_mode & 0o777, 0o600)

    def test_failed_restart_is_recorded_and_cooldown_still_applies(self):
        self.state.write_text(json.dumps({'startedAt': 'boot-1', 'failures': 2}))
        with patch.object(watchdog, 'inspect', return_value=observed()), patch.object(watchdog, 'run', side_effect=subprocess.TimeoutExpired('systemctl', 100)), patch.object(watchdog.time, 'time', return_value=1000):
            with self.assertRaises(subprocess.TimeoutExpired):
                watchdog.recover()
        self.assertEqual(json.loads(self.public.read_text())['lastRestart']['outcome'], 'command_failed')
        self.assertEqual(json.loads(self.state.read_text())['lastRestartAt'], 1000)
        with patch.object(watchdog, 'inspect', return_value=observed()), patch.object(watchdog, 'run') as command, patch.object(watchdog.time, 'time', return_value=1100):
            for _ in range(3):
                watchdog.recover()
        command.assert_not_called()
        self.assertEqual(json.loads(self.public.read_text())['action'], 'cooldown')

    def test_unwritable_public_status_does_not_prevent_recovery(self):
        self.state.write_text(json.dumps({'startedAt': 'boot-1', 'failures': 2}))
        with patch.object(watchdog, 'PUBLIC_STATUS', self.root / 'missing/status.json'), patch.object(watchdog, 'inspect', return_value=observed()), patch.object(watchdog, 'run') as command:
            watchdog.recover()
        self.assertEqual(command.call_args.args, ('systemctl', 'start', 'nest-runner'))
        self.assertEqual(json.loads(self.state.read_text())['lastNativeRestart']['outcome'], 'commands_completed')

if __name__ == '__main__':
    unittest.main()
