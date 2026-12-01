#!/usr/bin/env bash
# Operator-run installer for the root-owned Nest host controller and protocol v2 policy.
# It installs files and reloads systemd units; it never starts, stops or restarts a service.
set -euo pipefail

GH_VERSION=2.103.2
# From the official gh_2.103.2_checksums.txt (cli/cli release v2.103.2), linux_amd64 tarball.
GH_SHA256=62ccf747115ddc61237efffdde66a3c8f70ba249433dc64f70801089b59c59c8

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
native=$(cd -- "$here/../native" && pwd -P)
usage() {
  printf 'Usage: %s --policy <v2.json> --trusted-root <trusted_root.jsonl> --gh-tarball <gh_%s_linux_amd64.tar.gz> [--root <prefix>]\n' \
    "$0" "$GH_VERSION"
}
die() { printf 'install-controller: %s\n' "$*" >&2; exit 1; }

policy='' trusted='' gh_tarball='' root=''
while (($#)); do
  case $1 in
    --policy|--trusted-root|--gh-tarball|--root)
      (($# >= 2)) || { usage >&2; exit 2; }
      case $1 in
        --policy) policy=$2;; --trusted-root) trusted=$2;; --gh-tarball) gh_tarball=$2;;
        --root) [[ -d $2 ]] || die 'root prefix must be an existing directory'; root=$(cd -- "$2" && pwd -P);;
      esac
      shift 2;;
    -h|--help) usage; exit 0;;
    *) usage >&2; exit 2;;
  esac
done
[[ -n $policy && -n $trusted && -n $gh_tarball ]] || { usage >&2; exit 2; }
for input in "$policy" "$trusted" "$gh_tarball"; do
  [[ -f $input && ! -L $input ]] || die "not a regular file: $input"
done
[[ -n $root || $EUID == 0 ]] || die 'run as root (or pass --root for a staging prefix)'
[[ $root != / ]] || root=''

# Verify the pinned verifier before touching the host.
actual=$(sha256sum -- "$gh_tarball" | cut -d' ' -f1)
[[ $actual == "$GH_SHA256" ]] || die "gh tarball does not match pinned gh $GH_VERSION sha256"

stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
member="gh_${GH_VERSION}_linux_amd64/bin/gh"
tar -xzf "$gh_tarball" -C "$stage" --no-same-owner --no-same-permissions -- "$member" ||
  die 'gh tarball does not contain the gh binary'
[[ -f $stage/$member && ! -L $stage/$member && -s $stage/$member ]] || die 'invalid gh binary in tarball'

GH_PATH=/usr/local/lib/nest-ops/gh
TRUSTED_ROOT=/etc/nest/ops/trusted_root.jsonl
install -m 600 -- "$policy" "$stage/v2.json"
/usr/bin/python3 -I - "$here" "$stage/v2.json" "$trusted" "$GH_PATH" "$TRUSTED_ROOT" <<'PY' ||
import json, os, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from native_ops_policy import load_policy
loaded = load_policy(Path(sys.argv[2]), owner=os.geteuid())
if loaded is None:
    sys.exit('policy missing')
_, source = loaded
if (str(source.gh_path), str(source.trusted_root)) != (sys.argv[4], sys.argv[5]):
    sys.exit(f'policy gh_path and trusted_root must be {sys.argv[4]} and {sys.argv[5]}')
lines = [line for line in Path(sys.argv[3]).read_text().splitlines() if line.strip()]
if not lines or not all(isinstance(json.loads(line), dict) for line in lines):
    sys.exit('trusted root must be JSON lines from `gh attestation trusted-root`')
PY
  die 'invalid policy or trusted root'

lib=$root/usr/local/lib
ops=$root/etc/nest/ops
units=$root/etc/systemd/system
for dir in "$lib/nest-ops" "$ops"; do
  [[ ! -L $dir ]] || die "refusing symlinked $dir"
done

owner=()
((EUID != 0)) || owner=(-o root -g root)
guarded=(nest-api nest-engine nest-runner nest-caddy nest-livekit)
# source|mode|installed path
files=(
  "$stage/$member|755|/usr/local/lib/nest-ops/gh"
  "$here/native_ops_v2.py|644|/usr/local/lib/nest-ops/native_ops_v2.py"
  "$here/native_ops_release.py|644|/usr/local/lib/nest-ops/native_ops_release.py"
  "$here/native_ops_source.py|644|/usr/local/lib/nest-ops/native_ops_source.py"
  "$here/native_ops_policy.py|644|/usr/local/lib/nest-ops/native_ops_policy.py"
  "$here/native_ops_job.py|644|/usr/local/lib/nest-ops/native_ops_job.py"
  "$native/activation.py|644|/usr/local/lib/nest-ops/activation.py"
  "$here/nest-watchdog.py|755|/usr/local/lib/nest-watchdog.py"
  "$trusted|600|$TRUSTED_ROOT"
)
for unit in "${guarded[@]}"; do
  files+=("$native/activation-guard.conf|644|/etc/systemd/system/$unit.service.d/nest-activation.conf")
done
files+=(
  "$here/nest-deploy-v2-reconcile.service|644|/etc/systemd/system/nest-deploy-v2-reconcile.service"
  # The SSH entry point and the policy that enables it go last.
  "$here/nest-ops.py|755|/usr/local/lib/nest-ops.py"
  "$stage/v2.json|600|/etc/nest/ops/v2.json"
)

# Keep the previous controller for an operator restore.
backups=$root/opt/nest/backups
[[ -d $backups ]] || install -d -m 700 "${owner[@]}" -- "$backups"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
backup=$backups/controller-$stamp
n=1
until mkdir -m 700 -- "$backup" 2>/dev/null; do
  [[ -e $backup ]] || die "cannot create $backup"
  backup=$backups/controller-$stamp-$n
  n=$((n + 1))
done
for entry in "${files[@]}"; do
  path=${entry##*|}
  printf '%s\n' "$path" >> "$backup/installed.txt"
  if [[ -e $root$path ]]; then
    (cd -- "${root:-/}" && cp -a --parents -- "${path#/}" "$backup/")
  fi
done

install -d -m 755 "${owner[@]}" -- "$lib/nest-ops"
install -d -m 700 "${owner[@]}" -- "$ops"
[[ -d $units ]] || install -d -m 755 -- "$units"
for entry in "${files[@]}"; do
  IFS='|' read -r src mode path <<<"$entry"
  dest=$root$path
  dir=$(dirname -- "$dest")
  [[ -d $dir ]] || install -d -m 755 "${owner[@]}" -- "$dir"
  tmp=$(mktemp "$dir/.nest-install.XXXXXX")
  install -m "$mode" "${owner[@]}" -- "$src" "$tmp"
  mv -fT -- "$tmp" "$dest"
done

# New guards apply at each unit's next start; nothing running is interrupted.
systemctl daemon-reload
systemctl enable nest-deploy-v2-reconcile.service
printf 'Installed Nest host controller (gh %s); previous files saved in %s\n' "$GH_VERSION" "${backup#"$root"}"
