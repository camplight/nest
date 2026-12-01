"""Root-owned host policy that enables protocol v2. Absent means disabled."""
import json
import os
from pathlib import Path
import re
import stat

from native_ops_source import SourcePolicy
from native_ops_v2 import ID, REPO, ControllerPolicy, unique_object

POLICY_PATH = Path('/etc/nest/ops/v2.json')
# The only verifier and trust root locations; install-controller.sh installs both.
GH_PATH = Path('/usr/local/lib/nest-ops/gh')
TRUSTED_ROOT = Path('/etc/nest/ops/trusted_root.jsonl')
KEYS = {'target', 'repository_id', 'workflow_ref', 'publisher', 'gh_path', 'trusted_root'}
TARGET = r'[a-z0-9][a-z0-9-]{0,62}'
WORKFLOW_REF = REPO + r'/\.github/workflows/[A-Za-z0-9_.-]{1,100}\.ya?ml@refs/heads/[A-Za-z0-9_./-]{1,100}'
SIGNER_WORKFLOW = '.github/workflows/native-host.yml'
MAX_POLICY = 64 * 1024


class PolicyError(ValueError):
    """The installed policy is unsafe or malformed; v2 stays disabled."""


def absolute(value: object) -> Path:
    if (not isinstance(value, str) or not value.startswith('/') or len(value) > 4096
            or os.path.normpath(value) != value or '\0' in value):
        raise PolicyError('Invalid policy path')
    return Path(value)


def load_policy(path: Path = POLICY_PATH, *, owner: int = 0) -> tuple[ControllerPolicy, SourcePolicy] | None:
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return None
    except OSError as error:
        raise PolicyError('Unreadable policy') from error
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != owner or stat.S_IMODE(info.st_mode) != 0o600:
            raise PolicyError('Policy must be a regular root-owned 0600 file')
        with os.fdopen(fd, 'rb', closefd=False) as file:
            raw = file.read(MAX_POLICY + 1)
    finally:
        os.close(fd)
    if len(raw) > MAX_POLICY:
        raise PolicyError('Policy too large')
    try:
        values = json.loads(raw.decode('utf-8'), object_pairs_hook=unique_object)
    except (ValueError, RecursionError) as error:
        raise PolicyError('Invalid policy JSON') from error
    if not isinstance(values, dict) or values.keys() != KEYS:
        raise PolicyError('Invalid policy fields')
    text = {key: values[key] for key in ('target', 'repository_id', 'workflow_ref', 'publisher')}
    if (not all(isinstance(value, str) for value in text.values())
            or not re.fullmatch(TARGET, text['target']) or not re.fullmatch(ID, text['repository_id'])
            or not re.fullmatch(WORKFLOW_REF, text['workflow_ref']) or not re.fullmatch(REPO, text['publisher'])):
        raise PolicyError('Invalid policy values')
    gh_path, trusted_root = absolute(values['gh_path']), absolute(values['trusted_root'])
    if (gh_path, trusted_root) != (GH_PATH, TRUSTED_ROOT):
        raise PolicyError('Policy must use the installed verifier and trusted root')
    publisher = text['publisher']
    return (ControllerPolicy(text['target'], text['repository_id'], text['workflow_ref'], publisher),
            SourcePolicy(publisher, f'{publisher}/{SIGNER_WORKFLOW}', gh_path, trusted_root))
