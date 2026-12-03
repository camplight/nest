from dataclasses import replace
from pathlib import Path
import fcntl
import json
import tempfile
import time
import unittest
from unittest.mock import patch

import native_ops_job as job
from native_ops_job import (JobDependencies, Outcome, classify, reconcile, run_job,
                            systemd_command, FORWARD_SECONDS)
from native_ops_source import PublicReleaseSource, SourcePolicy
from native_ops_v2 import ControllerPolicy, Ledger, parse_request
from test_native_ops_v2 import request


class JobTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.ledger = Ledger(self.root / 'v2.sqlite', boot_id='previous-boot')
        raw = request()
        req = parse_request(json.dumps(raw).encode(), ControllerPolicy('test', '100', raw['workflow_ref'], 'example/nest'))
        self.record, _ = self.ledger.reserve(req)
        self.id = self.record['operation_id']
        self.calls = []
        self.lock = self.root / 'deployment.lock'
        self.marker = self.root / 'recovery-required'
        self.deps = JobDependencies(self.ledger, self.lock, self.marker, self.activate, lambda _: None, lambda: 100)

    def activate(self, req, operation_id, fd, deadline):
        self.calls.append((req.request_id, operation_id, deadline))
        return Outcome('succeeded')

    def test_claim_is_one_shot(self):
        run_job(self.id, self.deps)
        run_job(self.id, self.deps)
        self.assertEqual(self.ledger.status('100:200')['state'], 'succeeded')
        self.assertEqual(self.calls, [('100:200', self.id, 100 + 1500)])
        unit = systemd_command(self.id, Path('/usr/local/lib/nest-ops/worker'))
        self.assertIn('--property=RuntimeMaxSec=1770', unit)
        self.assertIn('--property=TimeoutStopSec=30', unit)
        self.assertIn('--property=ExitType=cgroup', unit)
        self.assertIn('--property=ExecStopPost=/usr/bin/python3 -E -s '
                      '/usr/local/lib/nest-ops/native_ops_job.py reconcile-exit ' + self.id, unit)
        self.assertEqual(FORWARD_SECONDS, 1500)

    def test_interruption_after_reserve(self):
        self.assertEqual(reconcile(self.id, self.deps)['state'], 'rejected')
        run_job(self.id, self.deps)
        self.assertEqual(self.calls, [])
        self.assertFalse(self.marker.exists())

    def test_hard_stop_preserves_gate(self):
        self.ledger.claim(self.id)
        self.marker.touch()
        state = reconcile(self.id, self.deps)
        self.assertEqual(state['state'], 'recovery_required')
        self.assertTrue(self.marker.exists())
        run_job(self.id, self.deps)
        self.assertEqual(self.calls, [])

    def test_boot_reconciles_only_prior_boot_jobs(self):
        self.ledger.claim(self.id)
        self.marker.touch()
        raw = request() | {'run_id': '201', 'request_id': '100:201'}
        never_started = parse_request(json.dumps(raw).encode(), ControllerPolicy('test', '100', raw['workflow_ref'], 'example/nest'))
        self.ledger.reserve(never_started)
        current = Ledger(self.ledger.path, boot_id='new-boot')
        current.reserve(replace(never_started, run_id='202', request_id='100:202'))
        job.reconcile_boot(replace(self.deps, ledger=current))
        self.assertEqual(current.status('100:200')['state'], 'recovery_required')
        self.assertEqual(current.status('100:201')['reason_code'], 'worker_not_started')
        self.assertEqual(current.status('100:202')['state'], 'queued')
        self.assertTrue(self.marker.exists())
        self.assertEqual(self.calls, [])

    def test_exit_without_claim_can_record_rejection_while_other_job_holds_lock(self):
        with self.lock.open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            state = reconcile(self.id, self.deps)
        self.assertEqual(state['reason_code'], 'worker_not_started')
        self.assertEqual(self.calls, [])

    def test_job_and_reconciler_tolerate_brief_lock_contention(self):
        for mode in ('run', 'reconcile'):
            with self.subTest(mode=mode), self.lock.open('a') as holder:
                fcntl.flock(holder, fcntl.LOCK_EX)
                raw = request() | {'run_id': '202', 'request_id': '100:202'} if mode == 'reconcile' else request()
                req = parse_request(json.dumps(raw).encode(), ControllerPolicy('test', '100', raw['workflow_ref'], 'example/nest'))
                rec, _ = self.ledger.reserve(req)
                op = rec['operation_id']
                if mode == 'reconcile':
                    self.ledger.claim(op)
                # Release a real flock when the waiter first yields; no scheduler timing dependency.
                with patch.object(job.time, 'sleep', side_effect=lambda _: fcntl.flock(holder, fcntl.LOCK_UN)):
                    if mode == 'run':
                        run_job(op, replace(self.deps, clock=time.monotonic))
                        self.assertEqual(self.ledger.status(req.request_id)['state'], 'succeeded')
                    else:
                        self.assertEqual(reconcile(op, self.deps)['reason_code'], 'worker_lost_before_activation')

    def test_busy_and_recovery_gate(self):
        with self.lock.open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.assertEqual(self.ledger.status('100:200')['state'], 'queued')
            with patch.object(job, 'LOCK_WAIT_SECONDS', 0.02, create=True):
                run_job(self.id, replace(self.deps, clock=time.monotonic))
        self.assertEqual(self.ledger.status('100:200')['reason_code'], 'busy')
        raw = request() | {'run_id': '201', 'request_id': '100:201'}
        req = parse_request(json.dumps(raw).encode(), ControllerPolicy('test', '100', raw['workflow_ref'], 'example/nest'))
        record, _ = self.ledger.reserve(req)
        self.marker.touch()
        run_job(record['operation_id'], self.deps)
        self.assertEqual(self.ledger.status('100:201')['reason_code'], 'recovery_gate')
        self.assertEqual(self.calls, [])

    def test_classification_preserves_known_post_cutoff_and_blocks_ambiguity(self):
        self.assertEqual(classify('cutoff', '', True).state, 'active_unhealthy')
        self.assertEqual(classify('cutoff', '', False).state, 'recovery_required')
        self.assertEqual(classify('restored', '', True).state, 'recovery_required')
        self.assertEqual(classify('verified', 'rolled_back', True).state, 'rolled_back')
        self.assertEqual(classify('verified', 'rolled_back', False).state, 'recovery_required')

    def test_release_rejection_reason_is_recorded(self):
        def reject(code):
            def activate(*_):
                raise job.ReleaseRejected(code)
            return activate

        for run_id, code, expected in (('210', 'provenance', 'provenance'),
                                       ('211', 'target_not_forward', 'target_not_forward'),
                                       ('212', 'Unexpected fixture identity', 'release_preflight_failed')):
            with self.subTest(code=code):
                raw = request() | {'run_id': run_id, 'request_id': '100:' + run_id}
                req = parse_request(json.dumps(raw).encode(), ControllerPolicy('test', '100', raw['workflow_ref'], 'example/nest'))
                rec, _ = self.ledger.reserve(req)
                run_job(rec['operation_id'], replace(self.deps, activate=reject(code)))
                status = self.ledger.status(req.request_id)
                self.assertEqual((status['state'], status['reason_code']), ('rejected', expected))


class WorkerEntryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.paths = job.InstallPaths(root / 'operations', root / 'native.json', root / 'app',
                                      root / 'releases', root / 'recovery-required')
        self.paths.operations.mkdir(mode=0o700)
        self.ledger = Ledger(self.paths.operations / 'v2.sqlite')
        raw = request()
        self.controller = ControllerPolicy('test', '100', raw['workflow_ref'], 'example/nest')
        self.source_policy = SourcePolicy('example/nest', 'example/nest/.github/workflows/native-host.yml',
                                          Path('/usr/local/lib/nest-ops/gh'), Path('/etc/nest/ops/trusted_root.jsonl'))
        record, _ = self.ledger.reserve(parse_request(json.dumps(raw).encode(), self.controller))
        self.id = record['operation_id']
        self.sources = []
        self.activations = []

    def factory(self, policy, *, scratch, deadline):
        source = PublicReleaseSource(policy, scratch=scratch, deadline=deadline)
        self.sources.append(source)
        return source

    def install(self, source, ledger, req, operation_id, fd, deadline, *, paths):
        self.activations.append((source, req.request_id, operation_id, paths))
        return Outcome('succeeded')

    def main(self, args, loaded=True, euid=0):
        return job.main(args, paths=self.paths, load=lambda _: (self.controller, self.source_policy) if loaded else None,
                        source_factory=self.factory, install=self.install, clear=lambda _: None, geteuid=lambda: euid)

    def test_job_run_uses_public_source(self):
        self.assertEqual(self.main(['run', self.id]), 0)
        self.assertEqual(self.main(['run', self.id]), 0)
        [(source, request_id, operation_id, paths)] = self.activations
        self.assertIsInstance(source, PublicReleaseSource)
        self.assertEqual((source.policy, source.scratch, source.owner), (self.source_policy, self.paths.operations, 0))
        self.assertGreater(source.deadline, time.monotonic() + 1400)
        self.assertEqual((request_id, operation_id, paths), ('100:200', self.id, self.paths))
        self.assertEqual(self.ledger.status('100:200')['state'], 'succeeded')
        self.assertEqual(job.WORKER, Path('/usr/local/lib/nest-ops/native_ops_job.py'))
        self.assertEqual(job.worker_command(self.id)[-7:], ['--', '/usr/bin/python3', '-E', '-s',
                                                            str(job.WORKER), 'run', self.id])
        self.assertIn('--unit=nest-deploy-v2-' + self.id, job.worker_command(self.id))

    def test_job_run_refuses_without_root_policy_or_valid_id(self):
        for args, loaded, euid in ((['run', self.id], False, 0), (['run', self.id], True, 1000),
                                   (['run', 'x' * 32], True, 0), (['run'], True, 0)):
            with self.subTest(args=args, loaded=loaded, euid=euid):
                self.assertNotEqual(self.main(args, loaded, euid), 0)
        self.assertEqual(self.activations, [])
        self.assertEqual(self.ledger.status('100:200')['state'], 'queued')


class PublicEndpointTests(unittest.TestCase):
    def test_endpoint_follows_installed_topology(self):
        for native, expected in (({'domain': 'nest.example.com'}, 'https://nest.example.com'),
                                 ({'domain': 'nest.example.com', 'tlsProxy': False}, 'https://nest.example.com'),
                                 ({'domain': 'http://127.0.0.1:8080'}, 'http://127.0.0.1:8080'),
                                 ({'domain': 'ruler.exe.xyz', 'tlsProxy': True}, 'http://127.0.0.1')):
            with self.subTest(native=native):
                self.assertEqual(job.public_endpoint(native), expected)
