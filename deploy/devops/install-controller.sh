#!/usr/bin/env bash
# Operator-run installer for the root-owned Nest host controller and protocol v2 policy.
# It installs files and reloads systemd units; it never starts, stops or restarts a service.
set -Eeuo pipefail

GH_VERSION=2.103.2
# From the official gh_2.103.2_checksums.txt (cli/cli release v2.103.2), linux_amd64 tarball.
GH_SHA256=62ccf747115ddc61237efffdde66a3c8f70ba249433dc64f70801089b59c59c8

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
native=$(cd -- "$here/../native" && pwd -P)
usage() {
  printf 'Usage: %s --policy <v2.json> --trusted-root <trusted_root.jsonl> --gh-tarball <gh_%s_linux_amd64.tar.gz> [--root <prefix> [--check-guards]]\n' \
    "$0" "$GH_VERSION"
}
die() { printf 'install-controller: %s\n' "$*" >&2; exit 1; }

policy='' trusted='' gh_tarball='' root='' check_guards=0
while (($#)); do
  case $1 in
    --policy|--trusted-root|--gh-tarball|--root)
      (($# >= 2)) || { usage >&2; exit 2; }
      case $1 in
        --policy) policy=$2;; --trusted-root) trusted=$2;; --gh-tarball) gh_tarball=$2;;
        --root) [[ -d $2 ]] || die 'root prefix must be an existing directory'; root=$(cd -- "$2" && pwd -P);;
      esac
      shift 2;;
    --check-guards) check_guards=1; shift;;
    -h|--help) usage; exit 0;;
    *) usage >&2; exit 2;;
  esac
done
[[ -n $policy && -n $trusted && -n $gh_tarball ]] || { usage >&2; exit 2; }
for input in "$policy" "$trusted" "$gh_tarball"; do
  [[ -f $input && ! -L $input ]] || die "not a regular file: $input"
done
[[ $root != / ]] || root=''
[[ -n $root || $EUID == 0 ]] || die 'run as root (or pass --root for a staging prefix)'
# A real host always checks the activation guards; a staging prefix only on request.
[[ -n $root ]] || check_guards=1

# Verify the pinned verifier before touching the host.
actual=$(sha256sum -- "$gh_tarball" | cut -d' ' -f1)
[[ $actual == "$GH_SHA256" ]] || die "gh tarball does not match pinned gh $GH_VERSION sha256"

stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
member="gh_${GH_VERSION}_linux_amd64/bin/gh"
tar -xzf "$gh_tarball" -C "$stage" --no-same-owner --no-same-permissions -- "$member" ||
  die 'gh tarball does not contain the gh binary'
[[ -f $stage/$member && ! -L $stage/$member && -s $stage/$member ]] || die 'invalid gh binary in tarball'

install -m 600 -- "$policy" "$stage/v2.json"
/usr/bin/python3 -I - "$here" "$stage/v2.json" "$trusted" <<'PY' ||
import json, os, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from native_ops_policy import load_policy
if load_policy(Path(sys.argv[2]), owner=os.geteuid()) is None:
    sys.exit('policy missing')
lines = [line for line in Path(sys.argv[3]).read_text().splitlines() if line.strip()]
for line in lines:
    value = json.loads(line)
    if not (isinstance(value, dict) and isinstance(value.get('mediaType'), str)
            and value['mediaType'].startswith('application/vnd.dev.sigstore.trustedroot+json')):
        sys.exit('trusted root lines must be Sigstore trusted roots')
if not lines:
    sys.exit('trusted root is empty')
PY
  die 'invalid policy or trusted root (use `gh attestation trusted-root` output)'

lib=$root/usr/local/lib
ops=$root/etc/nest/ops
units=$root/etc/systemd/system
for dir in "$lib/nest-ops" "$ops"; do
  [[ ! -L $dir ]] || die "refusing symlinked $dir"
done

owner=()
((EUID != 0)) || owner=(-o root -g root)
guarded=(nest-api nest-engine nest-runner nest-caddy nest-livekit)
POLICY=/etc/nest/ops/v2.json
# source|mode|installed path. The release owns /usr/local/lib/nest-watchdog.py.
files=(
  "$stage/$member|755|/usr/local/lib/nest-ops/gh"
  "$here/native_ops_v2.py|644|/usr/local/lib/nest-ops/native_ops_v2.py"
  "$here/native_ops_release.py|644|/usr/local/lib/nest-ops/native_ops_release.py"
  "$here/native_ops_source.py|644|/usr/local/lib/nest-ops/native_ops_source.py"
  "$here/native_ops_policy.py|644|/usr/local/lib/nest-ops/native_ops_policy.py"
  "$here/native_ops_job.py|644|/usr/local/lib/nest-ops/native_ops_job.py"
  "$native/activation.py|644|/usr/local/lib/nest-ops/activation.py"
  "$trusted|600|/etc/nest/ops/trusted_root.jsonl"
)
for unit in "${guarded[@]}"; do
  files+=("$native/activation-guard.conf|644|/etc/systemd/system/$unit.service.d/nest-activation.conf")
done
files+=(
  "$here/nest-deploy-v2-reconcile.service|644|/etc/systemd/system/nest-deploy-v2-reconcile.service"
  "$here/nest-ops.py|755|/usr/local/lib/nest-ops.py"
)
for entry in "${files[@]}"; do
  src=${entry%%|*}
  [[ -f $src && ! -L $src ]] || die "missing source file: $src"
done

systemd_call() {
  if [[ -n $root ]]; then
    printf 'would run: /usr/bin/systemctl %s\n' "$*"
  else
    /usr/bin/systemctl "$@"
  fi
}

# Serialize with deployments, restarts and the watchdog; hold the lock until exit.
state=$root/opt/nest/operations
[[ -d $state ]] || install -d -m 700 "${owner[@]}" -- "$state"
exec 9>>"$state/deployment.lock"
flock -w 3 9 || die 'another deployment operation holds the deployment lock; nothing changed'
[[ ! -e $root/var/lib/nest-watchdog/recovery-required ]] ||
  die 'deployment recovery gate is set; resolve recovery first; nothing changed'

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
for path in "${files[@]##*|}" "$POLICY"; do
  printf '%s\n' "$path" >> "$backup/installed.txt"
  if [[ -e $root$path ]]; then
    (cd -- "${root:-/}" && cp -a --parents -- "${path#/}" "$backup/")
  fi
done

# From here on, any failure puts back every file already replaced, and the old policy.
touched=() pending=''
restore() {
  local path tmp failed=0
  # A failing command substitution inherits this trap; only the installer itself restores.
  [[ $BASHPID == "$$" ]] || exit 1
  trap - ERR
  set +e
  printf 'install-controller: failed; restoring previous files from %s\n' "${backup#"$root"}" >&2
  [[ -z $pending ]] || rm -f -- "$pending"
  for path in "${touched[@]}"; do
    if [[ -e $backup$path ]]; then
      tmp=$(mktemp "$(dirname -- "$root$path")/.nest-restore.XXXXXX") &&
        cp -a -- "$backup$path" "$tmp" && mv -fT -- "$tmp" "$root$path" || { rm -f -- "$tmp"; failed=1; }
    else
      rm -f -- "$root$path" || failed=1
    fi
  done
  if [[ -z $root ]]; then /usr/bin/systemctl daemon-reload || failed=1; fi
  ((failed == 0)) || printf 'install-controller: ERROR: restore incomplete; copy %s back by hand\n' "$backup" >&2
  exit 1
}
trap restore ERR

# Disable v2 while modules are mixed: no policy, no v2 requests.
touched+=("$POLICY")
rm -f -- "$root$POLICY"

put() {  # source mode installed-path
  local dest=$root$3 dir
  dir=$(dirname -- "$dest")
  [[ -d $dir ]] || install -d -m 755 "${owner[@]}" -- "$dir"
  pending=$(mktemp "$dir/.nest-install.XXXXXX")
  install -m "$2" "${owner[@]}" -- "$1" "$pending"
  mv -fT -- "$pending" "$dest"
  pending=''
  touched+=("$3")
}
install -d -m 755 "${owner[@]}" -- "$lib/nest-ops"
install -d -m 700 "${owner[@]}" -- "$ops"
[[ -d $units ]] || install -d -m 755 -- "$units"
for entry in "${files[@]}"; do
  IFS='|' read -r src mode path <<<"$entry"
  put "$src" "$mode" "$path"
done

if ((check_guards)); then
  # Ask the new guard what the ExecCondition will answer at each unit's next start.
  for unit in "${guarded[@]}"; do
    if ! /usr/bin/python3 -I "$lib/nest-ops/activation.py" guard "$unit.service"; then
      printf 'install-controller: activation guard would refuse to start %s.service\n' "$unit" >&2
      restore
    fi
  done
else
  echo 'Skipping activation guard check under --root (pass --check-guards to run it).'
fi

# The policy goes last: v2 is enabled only once everything else is in place.
put "$stage/v2.json" 600 "$POLICY"
systemd_call daemon-reload
systemd_call enable nest-deploy-v2-reconcile.service
trap - ERR
printf 'Installed Nest host controller (gh %s); previous files saved in %s\n' "$GH_VERSION" "${backup#"$root"}"
