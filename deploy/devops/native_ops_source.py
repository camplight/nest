"""Public GitHub release source: token-free download, offline provenance, public ancestry."""
from collections.abc import Callable
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
from typing import BinaryIO
from urllib.request import Request, urlopen

from native_ops_release import INSTALL_MIN_SECONDS, LIMIT, ReleaseRejected
from native_ops_v2 import ASSET, REPO, SHA, Release

GITHUB = 'https://github.com'
API = 'https://api.github.com'
BUNDLE_SUFFIX = '.sigstore.json'
BUNDLE_LIMIT = 1024 ** 2
ASSET_SECONDS = 900
BUNDLE_SECONDS = 60
VERIFY_SECONDS = 120
API_SECONDS = 10
API_LIMIT = 16 * 1024 ** 2
SOURCE_REF = 'refs/heads/main'
SAFE_PATH = '/usr/sbin:/usr/bin:/sbin:/bin'

Fetch = Callable[[str, Path, int, float], None]
Run = Callable[[list[str], dict[str, str], float], int]
ReadJson = Callable[[str, float], dict]


@dataclass(frozen=True)
class SourcePolicy:
    publisher: str
    signer_workflow: str
    gh_path: Path
    trusted_root: Path


def curl_fetch(url: str, dest: Path, cap: int, timeout: float) -> None:
    subprocess.run(['/usr/bin/curl', '--proto', '=https', '--proto-redir', '=https', '--tlsv1.2',
                    '--fail', '--silent', '--show-error', '--location', '--max-redirs', '5',
                    '--max-filesize', str(cap), '--max-time', str(int(timeout)), '--output', str(dest), url],
                   check=True, timeout=timeout + 5, stdin=subprocess.DEVNULL,
                   env={'PATH': SAFE_PATH, 'LANG': 'C.UTF-8'})


def offline_run(argv: list[str], env: dict[str, str], timeout: float) -> int:
    # A new network namespace has only a down loopback: the verifier cannot reach GitHub.
    return subprocess.run(['/usr/bin/unshare', '--net', '--', *argv], env=env, timeout=timeout,
                          stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL).returncode


def public_json(url: str, timeout: float) -> dict:
    request = Request(url, headers={'Accept': 'application/vnd.github+json', 'User-Agent': 'nest-host-controller',
                                    'X-GitHub-Api-Version': '2022-11-28'})
    with urlopen(request, timeout=timeout) as response:
        body = response.read(API_LIMIT + 1)
    if len(body) > API_LIMIT:
        raise ValueError('Response too large')
    return json.loads(body)


def usable(path: Path, owner: int, *, executable: bool = False) -> bool:
    """Only a non-empty, owner-controlled regular file may influence verification."""
    try:
        info = path.stat()
        return (path.is_absolute() and path.is_file() and info.st_size > 0 and info.st_uid == owner
                and not info.st_mode & 0o022 and (not executable or os.access(path, os.X_OK)))
    except OSError:
        return False


class PublicReleaseSource:
    def __init__(self, policy: SourcePolicy, *, fetch: Fetch = curl_fetch, run: Run = offline_run,
                 read_json: ReadJson = public_json, scratch: Path | None = None,
                 deadline: float | None = None, clock: Callable[[], float] = time.monotonic, owner: int = 0):
        self.policy = policy
        self.fetch = fetch
        self.run = run
        self.read_json = read_json
        self.scratch = scratch
        self.deadline = deadline
        self.clock = clock
        self.owner = owner

    def budget(self, limit: float) -> float:
        """Spend only the forward budget that leaves the installer its minimum time."""
        if self.deadline is None:
            return limit
        remaining = self.deadline - INSTALL_MIN_SECONDS - self.clock()
        if remaining <= 0:
            raise ReleaseRejected('deadline')
        return min(limit, remaining)

    def url(self, artifact: Release) -> str:
        if (artifact.repository != self.policy.publisher or not re.fullmatch(REPO, artifact.repository)
                or not re.fullmatch(SHA, artifact.commit) or artifact.tag != f'native-{artifact.commit}'
                or artifact.asset != ASSET):
            raise ReleaseRejected('invalid_release')
        return f'{GITHUB}/{artifact.repository}/releases/download/{artifact.tag}/{artifact.asset}'

    def open_asset(self, artifact: Release) -> BinaryIO:
        url = self.url(artifact)
        timeout = self.budget(ASSET_SECONDS)
        with tempfile.TemporaryDirectory(dir=self.scratch, prefix='v2-download-') as tmp:
            path = Path(tmp) / artifact.asset
            try:
                self.fetch(url, path, LIMIT, timeout)
                # The open handle outlives the directory; the bytes are freed on close.
                return path.open('rb')
            except (OSError, subprocess.SubprocessError) as error:
                raise ReleaseRejected('download_failed') from error

    def verify_provenance(self, artifact: Release, path: Path) -> None:
        url = self.url(artifact) + BUNDLE_SUFFIX
        policy = self.policy
        if (not usable(policy.gh_path, self.owner, executable=True)
                or not usable(policy.trusted_root, self.owner)):
            raise ReleaseRejected('provenance')
        with tempfile.TemporaryDirectory(dir=self.scratch, prefix='v2-verify-') as tmp:
            bundle, home, config = (Path(tmp) / name for name in ('bundle' + BUNDLE_SUFFIX, 'home', 'gh-config'))
            try:
                self.fetch(url, bundle, BUNDLE_LIMIT, self.budget(BUNDLE_SECONDS))
                if not bundle.is_file() or bundle.stat().st_size > BUNDLE_LIMIT:
                    raise ReleaseRejected('provenance')
                home.mkdir(mode=0o700)
                config.mkdir(mode=0o700)
                # Never inherit the caller's environment: no GitHub token, config or proxy.
                env = {'PATH': SAFE_PATH, 'LANG': 'C.UTF-8', 'HOME': str(home), 'GH_CONFIG_DIR': str(config),
                       'GH_NO_UPDATE_NOTIFIER': '1', 'GH_PROMPT_DISABLED': '1', 'NO_COLOR': '1'}
                argv = [str(policy.gh_path), 'attestation', 'verify', str(path), '--bundle', str(bundle),
                        '--custom-trusted-root', str(policy.trusted_root), '--repo', policy.publisher,
                        '--signer-workflow', policy.signer_workflow, '--source-ref', SOURCE_REF,
                        '--source-digest', artifact.commit, '--deny-self-hosted-runners']
                status = self.run(argv, env, self.budget(VERIFY_SECONDS))
            except ReleaseRejected:
                raise
            except Exception as error:
                raise ReleaseRejected('provenance') from error
        if status != 0:
            raise ReleaseRejected('provenance')

    def is_ancestor(self, active_commit: str, target_commit: str) -> bool:
        if not (isinstance(active_commit, str) and isinstance(target_commit, str)
                and re.fullmatch(SHA, active_commit) and re.fullmatch(SHA, target_commit)):
            raise ReleaseRejected('invalid_release')
        url = f'{API}/repos/{self.policy.publisher}/compare/{active_commit}...{target_commit}?per_page=1'
        try:
            status = self.read_json(url, self.budget(API_SECONDS)).get('status')
        except ReleaseRejected:
            raise
        except Exception as error:
            raise ReleaseRejected('ancestry_unknown') from error
        if status not in {'ahead', 'behind', 'diverged', 'identical'}:
            raise ReleaseRejected('ancestry_unknown')
        return status == 'ahead'
