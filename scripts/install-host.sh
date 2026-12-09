#!/usr/bin/env bash
# Root-owned, repeatable native installer. All application builds happen in CI.
set -euo pipefail
umask 077
root=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
usage() { echo 'Usage: sudo scripts/install-host.sh --release FILE --sha256 HEX --domain HOST [--env-file PRIVATE_FILE] [--import-docker] [--pause-runner|--resume-runner] [--enable-livekit] [--tls-proxy]'; }
artifact= digest= domain= env_file=
import_docker=0
runner_mode=preserve
enable_livekit=0
tls_proxy=0
while (($#)); do
  case "$1" in
    --release|--sha256|--domain|--env-file)
      (($# >= 2)) || { usage >&2; exit 2; }
      case "$1" in --release) artifact=$2;; --sha256) digest=$2;; --domain) domain=$2;; --env-file) env_file=$2;; esac
      shift 2;;
    --import-docker) import_docker=1; shift;;
    --enable-livekit) enable_livekit=1; shift;;
    --tls-proxy) tls_proxy=1; shift;;
    --pause-runner|--resume-runner)
      [[ $runner_mode == preserve ]] || { echo 'Choose one runner mode.' >&2; exit 2; }
      runner_mode=${1#--}; shift;;
    --help|-h) usage; exit 0;;
    *) usage >&2; exit 2;;
  esac
done
[[ $EUID == 0 && $(uname -s) == Linux ]] || { echo 'Requires root on Linux.' >&2; exit 1; }
# Runtime budgets reserve more than 1 GiB outside Nest on a 4 GiB host.
[[ $(awk '/MemTotal:/ {print $2}' /proc/meminfo) -ge 3670016 ]] || { echo 'Native Nest requires a host with at least 4 GiB RAM.' >&2; exit 1; }

# Persisted so controller-driven upgrades, which pass only --domain, keep the topology.
if [[ -f /etc/nest/tls-proxy ]]; then tls_proxy=1; fi
[[ -f "$artifact" && $digest =~ ^[a-f0-9]{64}$ && $domain =~ ^([a-zA-Z0-9.-]+|http://127\.0\.0\.1:[0-9]+)$ ]] || { usage >&2; exit 2; }
# shellcheck source=/dev/null
source /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 24.04 ]] || { echo 'Supported host: Ubuntu 24.04.' >&2; exit 1; }
if [[ $tls_proxy == 1 ]]; then
  # An upstream proxy (e.g. exe.dev) owns TLS and the public name; Caddy serves plain HTTP on :80.
  [[ $domain != http://* ]] || { echo '--tls-proxy needs the public hostname as --domain.' >&2; exit 2; }
  [[ $enable_livekit == 0 ]] || { echo 'LiveKit needs direct public ports; it is unavailable with --tls-proxy.' >&2; exit 2; }
  if ! systemctl is-active --quiet nest-caddy && [[ -n $(ss -Htln 'sport = :80') ]]; then
    echo 'Port 80 is already in use. Stop the image default web server first (e.g. systemctl disable --now nginx).' >&2; exit 1
  fi
fi
[[ ! -e /app || -L /app ]] || { echo '/app must be absent or an existing managed symlink.' >&2; exit 1; }
[[ -z $env_file || -f $env_file ]] || { echo 'Private environment file missing.' >&2; exit 1; }
[[ -n $env_file || -f /etc/nest/runtime.env || $import_docker == 1 ]] || { echo 'Provide --env-file on first installation.' >&2; exit 1; }
if [[ $import_docker == 0 ]] && command -v docker >/dev/null && [[ $(docker inspect -f '{{.State.Running}}' nest-nest-1 2>/dev/null || true) == true ]]; then
  echo 'Docker Nest is running. Follow the offline migration procedure before native activation.' >&2; exit 1
fi
# shellcheck source=../deploy/native/versions.env
source "$root/deploy/native/versions.env"
case $(uname -m) in x86_64) arch=amd64; node_arch=x64;; aarch64) arch=arm64; node_arch=arm64;; *) echo 'Unsupported CPU architecture.' >&2; exit 1;; esac
install -d -m 700 /opt/nest/operations /opt/nest/backups
if [[ ${NEST_HOST_LOCK_FD:-} =~ ^[0-9]+$ && $(readlink "/proc/$$/fd/$NEST_HOST_LOCK_FD") == /opt/nest/operations/deployment.lock ]]; then
  exec 9<&"$NEST_HOST_LOCK_FD"
else
  exec 9>/opt/nest/operations/deployment.lock
fi
flock -w 10 9 || { echo 'Another deployment is active.' >&2; exit 1; }
printf '%s  %s\n' "$digest" "$artifact" | sha256sum --check --status
# Reject insufficient space before extraction, package installation or downtime.
python3 "$root/deploy/native/storage.py" install --artifact "$artifact"
work=$(mktemp -d /opt/nest/host-stage.XXXXXX)
restore_watchdog=0
managed_operation=${NEST_HOST_OPERATION_ID:-}
activation_helper="$root/deploy/native/activation.py"
if [[ -n $managed_operation ]]; then
  [[ $managed_operation =~ ^[a-f0-9]{32}$ && ${NEST_HOST_LOCK_FD:-} =~ ^[0-9]+$ &&
     $(readlink "/proc/$$/fd/$NEST_HOST_LOCK_FD") == /opt/nest/operations/deployment.lock &&
     $import_docker == 0 ]] || exit 1
  # The guard and every managed transition must share the pinned host implementation.
  activation_helper=/usr/local/lib/nest-ops/activation.py
  [[ -f $activation_helper ]] || { echo 'Missing independently installed activation guard.' >&2; exit 1; }
  for unit in nest-api nest-engine nest-runner nest-caddy nest-livekit; do
    guard="/etc/systemd/system/$unit.service.d/nest-activation.conf"
    grep -Fxq 'ExecCondition=+/usr/bin/python3 -I /usr/local/lib/nest-ops/activation.py guard %n' "$guard" &&
      systemctl show "$unit.service" --property=DropInPaths --value | grep -Fqw "$guard" || {
        echo 'Required systemd guard is not loaded.' >&2; exit 1;
      }
  done
fi
operation_id=${managed_operation:-$(tr -d '-' </proc/sys/kernel/random/uuid)}
activation() { /usr/bin/python3 -I "$activation_helper" "$@"; }
runner_probe() {
  "$node_dir/bin/node" --env-file=/etc/nest/runtime.env --input-type=module -e '
    import {spawnSync} from "node:child_process";
    process.exit(spawnSync("/usr/bin/python3", ["-I", ...process.argv.slice(1)], {stdio:"inherit"}).status ?? 1);
  ' "$activation_helper" "$@"
}
finish() {
  result=$?
  trap - EXIT
  rm -rf "$work" || true
  if [[ $restore_watchdog == 1 ]]; then
    # This must run even if rollback's service start or health check fails.
    systemctl start nest-native-watchdog.timer || echo 'ERROR: watchdog timer could not be restored' >&2
  fi
  if [[ -f /var/lib/nest-watchdog/recovery-required ]]; then
    echo 'Deployment recovery gate remains set; automatic restarts are blocked.' >&2
  fi
  exit "$result"
}
trap finish EXIT
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends ca-certificates curl xz-utils python3 python3-venv rsync git gh openssh-client >/dev/null
# Keep the small-host swap reserve reproducible. Never change the laptop/VM host
# kernel from a container rehearsal, or truncate/format an existing swap file.
if ! systemd-detect-virt --container --quiet && [[ $(awk '/SwapTotal:/ {print $2}' /proc/meminfo) -lt 2048000 ]]; then
  if [[ ! -e /swap-nest-native ]]; then
    fallocate -l 2G /swap-nest-native
    chmod 600 /swap-nest-native
    mkswap /swap-nest-native >/dev/null
  fi
  [[ $(blkid -p -s TYPE -o value /swap-nest-native) == swap ]] || { echo 'Existing swap file needs operator review.' >&2; exit 1; }
  chmod 600 /swap-nest-native
  if ! swapon --show=NAME --noheadings | awk '$1 == "/swap-nest-native" {found=1} END {exit !found}'; then swapon /swap-nest-native; fi
  if ! awk '$1 == "/swap-nest-native" {found=1} END {exit !found}' /etc/fstab; then printf '/swap-nest-native none swap sw 0 0\n' >> /etc/fstab; fi
fi
install -d -m 755 /opt/nest/releases /opt/nest/tools /etc/nest
python3 - "$artifact" "$work/release" <<'PY'
import pathlib,sys,tarfile
p=pathlib.Path(sys.argv[2]); p.mkdir()
with tarfile.open(sys.argv[1]) as tar:
    tar.extractall(p,filter='data')
PY
release="$work/release"
mapfile -t meta < <(python3 - "$release" "$root/deploy/native/versions.env" "$node_arch" "$NODE_VERSION" <<'PY'
import hashlib,json,pathlib,re,sys
r=pathlib.Path(sys.argv[1]); m=json.loads((r/'nest-release.json').read_text())
assert m['format']==1 and m['platform']=='linux' and m['arch']==sys.argv[3] and m['node']=='v'+sys.argv[4], 'Wrong release platform/Node'
assert re.fullmatch('[a-f0-9]{40}',m['commit']) and re.fullmatch('[a-f0-9]{40}',m['engine'])
for field,name in [('pins','deploy/native/versions.env'),('lock','package-lock.json'),('agentLock','deploy/native/agent-clis/package-lock.json')]:
    assert hashlib.sha256((r/name).read_bytes()).hexdigest()==m[field], 'Release metadata mismatch'
assert hashlib.sha256(pathlib.Path(sys.argv[2]).read_bytes()).hexdigest()==m['pins'], 'Installer and release version pins differ'
for path in ['node_modules/tsx','apps/user-ui/dist/index.html','apps/admin-ui/dist/index.html','vendor/orgops/apps/api/src/app.ts','deploy/native/agent-clis/node_modules/.bin/codex','deploy/native/agent-clis/node_modules/.bin/claude']:
    assert (r/path).exists(), 'Incomplete prebuilt release'
assert '/admin/assets/' in (r/'apps/admin-ui/dist/index.html').read_text(), 'Wrong admin asset base'
print(m['commit'])
PY
)
[[ ${#meta[@]} == 1 && ${meta[0]} =~ ^[a-f0-9]{40}$ ]] || { echo 'Invalid release.' >&2; exit 1; }
sha=${meta[0]}
fetch() { curl --fail --silent --show-error --location --retry 3 --proto '=https' --tlsv1.2 "$1" -o "$2"; }
node_dir="/opt/nest/tools/node-$NODE_VERSION-$arch"
if [[ ! -x "$node_dir/bin/node" ]]; then
  fetch "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$node_arch.tar.xz" "$work/node.tar.xz"
  node_key="NODE_SHA256_$arch"
  printf '%s  %s\n' "${!node_key}" "$work/node.tar.xz" | sha256sum --check --status
  mkdir "$work/node"
  tar -xJf "$work/node.tar.xz" --strip-components=1 -C "$work/node"
  chmod -R a+rX "$work/node"
  mv "$work/node" "$node_dir"
fi
[[ $("$node_dir/bin/node" --version) == "v$NODE_VERSION" ]]
caddy_dir="/opt/nest/tools/caddy-$CADDY_VERSION-$arch"
if [[ ! -x "$caddy_dir/caddy" ]]; then
  fetch "https://github.com/caddyserver/caddy/releases/download/v$CADDY_VERSION/caddy_${CADDY_VERSION}_linux_$arch.tar.gz" "$work/caddy.tar.gz"
  caddy_key="CADDY_SHA512_$arch"
  printf '%s  %s\n' "${!caddy_key}" "$work/caddy.tar.gz" | sha512sum --check --status
  mkdir "$work/caddy"
  tar -xzf "$work/caddy.tar.gz" -C "$work/caddy" caddy
  chmod -R a+rX "$work/caddy"
  mv "$work/caddy" "$caddy_dir"
fi
[[ $("$caddy_dir/caddy" version) == "v$CADDY_VERSION "* ]]
livekit_dir="/opt/nest/tools/livekit-$LIVEKIT_VERSION-$arch"
if [[ ! -x "$livekit_dir/livekit-server" ]]; then
  fetch "https://github.com/livekit/livekit/releases/download/v$LIVEKIT_VERSION/livekit_${LIVEKIT_VERSION}_linux_$arch.tar.gz" "$work/livekit.tar.gz"
  livekit_key="LIVEKIT_SHA256_$arch"
  printf '%s  %s\n' "${!livekit_key}" "$work/livekit.tar.gz" | sha256sum --check --status
  mkdir "$work/livekit"
  tar -xzf "$work/livekit.tar.gz" -C "$work/livekit" livekit-server
  chmod -R a+rX "$work/livekit"
  mv "$work/livekit" "$livekit_dir"
fi
[[ $("$livekit_dir/livekit-server" --version) == *"$LIVEKIT_VERSION"* ]]
id nest-livekit >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin nest-livekit

if ! id node >/dev/null 2>&1; then
  # Existing migrations must pre-create the original UID/GID (1000). Fresh hosts
  # can use the distro's next free UID; units reference the account by name.
  useradd --create-home --user-group --shell /bin/bash node
fi
id caddy >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/nest-caddy --shell /usr/sbin/nologin caddy
install -d -m 700 -o node -g node /var/lib/nest/engine /var/lib/nest/product /var/lib/nest/files
install -d -m 755 /var/lib/nest-caddy
install -d -m 700 -o caddy -g caddy /var/lib/nest-caddy/data /var/lib/nest-caddy/config
# Both releases use the same persistent state and identity, never a fresh DB copy.
for pair in '.nest-data:engine' '.nest-product:product' 'files:files'; do
  name=${pair%%:*}; area=${pair#*:}
  [[ ! -e "$release/$name" && ! -L "$release/$name" ]] || { echo 'Release contains runtime data.' >&2; exit 1; }
  ln -s "/var/lib/nest/$area" "$release/$name"
done
ln -s /etc/nest/runtime.env "$release/.env"
chown -hR root:root "$release"
# Runtime links must not be followed by chmod/chown.
find "$release" -type d -exec chmod 755 {} +
find "$release" -type f -exec chmod a+r,go-w {} +
[[ ! -e /opt/nest/releases/$sha ]] || { [[ $(cat "/opt/nest/releases/$sha/.artifact-sha256") == "$digest" ]] || { echo 'Immutable release already exists with a different checksum.' >&2; exit 1; }; }
if [[ ! -d /opt/nest/releases/$sha ]]; then
  printf '%s\n' "$digest" > "$release/.artifact-sha256"
  cp "$release/nest-release.json" "$release/nest-host.json"
  mv "$release" "/opt/nest/releases/$sha"
fi
release="/opt/nest/releases/$sha"
backup="/opt/nest/backups/host-$(date -u +%Y%m%dT%H%M%S)-$$"
mkdir -m 700 "$backup"
if [[ $import_docker == 1 ]]; then
  [[ ! -f /etc/nest/native.json && $(id -u node) == 1000 && $(id -g node) == 1000 ]] || { echo 'Import requires the original node UID/GID 1000 and no active native installation.' >&2; exit 1; }
  for area in engine product files; do
    [[ -z $(find "/var/lib/nest/$area" -mindepth 1 -maxdepth 1 -print -quit) ]] || { echo 'Import target is not empty; preserve/recover it before retrying.' >&2; exit 1; }
  done
  docker inspect nest-nest-1 nest-caddy-1 > "$backup/docker.json"
  python3 - "$backup/docker.json" "$sha" <<'PYCODE'
import json,sys
rows=json.load(open(sys.argv[1])); app=rows[0]
assert app['Config']['Labels'].get('org.opencontainers.image.revision')==sys.argv[2], 'Import must use the currently deployed revision'
assert len(rows)==2 and rows[1]['Name']=='/nest-caddy-1'
for path in ('/app/.nest-data','/app/.nest-product','/app/files'):
    assert any(m['Destination']==path and m['Type']=='volume' for m in app['Mounts']), 'Unexpected runtime volume'
PYCODE
  df -Pk /var/lib/nest > "$backup/disk-before.txt"
fi
old_release=
if [[ -L /app ]]; then old_release=$(readlink -f /app); fi
for link in node caddy livekit; do readlink "/opt/nest/$link" > "$backup/$link.link" || true; done
cp -a /etc/nest "$backup/config"
[[ ! -f /usr/local/lib/nest-watchdog.py ]] || cp -a /usr/local/lib/nest-watchdog.py "$backup/watchdog"
install -d "$backup/units"
install -d "$backup/commands"
for tool in node npm npx; do
  if [[ -e /usr/local/bin/$tool || -L /usr/local/bin/$tool ]]; then cp -a "/usr/local/bin/$tool" "$backup/commands/$tool"; fi
done
for unit in nest-api.service nest-engine.service nest-runner.service nest-caddy.service nest-livekit.service nest-native-watchdog.service nest-native-watchdog.timer nest.slice; do
  [[ ! -f /etc/systemd/system/$unit ]] || cp -a "/etc/systemd/system/$unit" "$backup/units/"
done
printf '%s\n' "$old_release" > "$backup/release"
# Public provider availability is a deployment invariant, not a credential dump.
# An already unavailable engine does not prevent an explicitly requested recovery.
python3 - "$backup/google-sign-in.json" <<'PY'
import json,pathlib,sys,urllib.request
state={'available':False}
try:
    with urllib.request.urlopen('http://127.0.0.1:8787/api/auth/google/config',timeout=5) as response:
        data=json.load(response)
    if isinstance(data.get('enabled'),bool):
        state={'available':True,'enabled':data['enabled'],'allowedDomain':data.get('allowedDomain')}
except Exception: pass
pathlib.Path(sys.argv[1]).write_text(json.dumps(state))
PY
# Recheck immediately before downtime: staging/other writers may consume space.
python3 "$root/deploy/native/storage.py" snapshot
activation begin "$operation_id" "$old_release" "$release" "$backup"
recover() {
  result=$?
  trap - ERR TERM
  # Name the failed step: several readiness checks are deliberately quiet.
  echo "Activation step failed (exit $result) at install-host.sh line ${1:-?}: ${2:-unknown}" >&2
  if activation rollback_allowed "$operation_id"; then
    if [[ -f $backup/units/nest-native-watchdog.timer ]]; then restore_watchdog=1; fi
    rollback_units=(nest-native-watchdog.timer nest-native-watchdog.service nest-caddy.service
                    nest-livekit.service nest-runner.service nest-api.service nest-engine.service)
    # A fresh host may not have these units yet. Ignore the group stop status,
    # but require an affirmative inactive/failed state from systemd for each unit.
    systemctl stop "${rollback_units[@]}" 2>/dev/null || true
    for unit in "${rollback_units[@]}"; do
      state=$(systemctl show "$unit" --property=ActiveState --value) || exit 1
      case $state in
        inactive|failed) ;;
        *) echo "Cannot confirm $unit stopped; refusing automatic restore." >&2; exit 1;;
      esac
    done
    activation restore "$operation_id"
    for area in engine product; do [[ ! -f /var/lib/nest/$area/nest.sqlite ]] || chown node:node "/var/lib/nest/$area/nest.sqlite"; done
    rsync -a --delete "$backup/config/" /etc/nest/
    [[ ! -f $backup/watchdog ]] || install -m 755 "$backup/watchdog" /usr/local/lib/nest-watchdog.py
    for link in node caddy livekit; do
      if [[ -s $backup/$link.link ]]; then
        ln -sfn "$(cat "$backup/$link.link")" "/opt/nest/$link"
      else
        rm -f "/opt/nest/$link"
      fi
    done
    for tool in node npm npx; do
      rm -f "/usr/local/bin/$tool"
      if [[ -e $backup/commands/$tool || -L $backup/commands/$tool ]]; then cp -a "$backup/commands/$tool" "/usr/local/bin/$tool"; fi
    done
    rm -f /etc/systemd/system/nest-{api,engine,runner,caddy,livekit,native-watchdog}.service /etc/systemd/system/nest-native-watchdog.timer /etc/systemd/system/nest.slice
    cp -a "$backup/units/." /etc/systemd/system/
    systemctl daemon-reload
    if [[ -n $old_release && -d $old_release ]]; then
      ln -sfn "$old_release" /app
      for tool in codex claude; do ln -sfn "$old_release/deploy/native/agent-clis/node_modules/.bin/$tool" "/usr/local/bin/$tool"; done
      sync -f /var/lib/nest /opt/nest /etc/nest /etc/systemd/system /
      activation restored "$operation_id"
      systemctl reset-failed nest-engine nest-api nest-runner nest-caddy 2>/dev/null || true
      if [[ -f /etc/nest/livekit-enabled ]]; then systemctl start nest-livekit; else systemctl disable nest-livekit 2>/dev/null || true; fi
      systemctl start nest-engine nest-api
      if [[ ! -f /etc/nest/runner-paused ]]; then systemctl start nest-runner; fi
      systemctl start nest-caddy
      curl --fail --silent --show-error --max-time 5 --retry 30 --retry-all-errors --retry-delay 1 --output /dev/null http://127.0.0.1:8787/health
    else
      systemctl disable nest-engine nest-api nest-runner nest-caddy nest-livekit nest-native-watchdog.timer 2>/dev/null || true
      rm -f /app
      sync -f /var/lib/nest /opt/nest /etc/nest /etc/systemd/system /
      activation restored "$operation_id"
    fi
    if [[ -f $backup/docker.json ]]; then
      python3 - "$backup/docker.json" <<'PYCODE'
import json,subprocess,sys
for row in json.load(open(sys.argv[1])):
    policy=row['HostConfig']['RestartPolicy']; value=policy['Name']
    if value=='on-failure' and policy['MaximumRetryCount']: value+=':'+str(policy['MaximumRetryCount'])
    subprocess.run(['docker','update','--restart='+value,row['Id']],check=True,stdout=subprocess.DEVNULL)
    subprocess.run(['docker','start',row['Id']],check=True,stdout=subprocess.DEVNULL)
PYCODE
      failed_state="/var/lib/nest-failed-import-$$"
      mv /var/lib/nest "$failed_state"
      printf '%s\n' "$failed_state" > "$backup/failed-native-state"
      install -d -m 700 -o node -g node /var/lib/nest/engine /var/lib/nest/product /var/lib/nest/files
      if [[ -f $backup/watchdog-enabled ]]; then systemctl enable --now nest-watchdog.timer || true; fi
    fi
    activation verify "$operation_id"
    if [[ -z $managed_operation ]]; then activation clear "$operation_id"; fi
    echo "Activation failed; rollback completed. Backup: $backup" >&2
  else
    # A recognized post-cutoff failure must not become a successful deploy
    # receipt merely because an operator later resolves it.
    activation failed "$operation_id" || true
  fi
  exit "$result"
}
trap 'recover "$LINENO" "$BASH_COMMAND"' ERR
trap 'false' TERM
# Hold the public proxy closed throughout snapshot, schema migration and checks.
systemctl stop nest-caddy.service nest-livekit.service nest-runner.service nest-api.service nest-engine.service 2>/dev/null || true
for unit in nest-caddy nest-livekit nest-runner nest-api nest-engine; do
  if systemctl is-active --quiet "$unit"; then echo 'A service did not stop; refusing backup.' >&2; false; fi
done
if [[ $import_docker == 1 ]]; then
  if systemctl is-enabled --quiet nest-watchdog.timer 2>/dev/null; then touch "$backup/watchdog-enabled"; fi
  systemctl disable --now nest-watchdog.timer 2>/dev/null || true
  systemctl stop nest-watchdog.service 2>/dev/null || true
  docker update --restart=no nest-nest-1 nest-caddy-1 >/dev/null
  docker stop --time 30 nest-caddy-1 nest-nest-1 >/dev/null
  # Docker volumes remain the untouched rollback source. Check room before copying.
  python3 - "$backup/docker.json" <<'PYCODE'
import json,pathlib,shutil,subprocess,sys
rows=json.load(open(sys.argv[1])); app=rows[0]
pairs={ '/app/.nest-data':'/var/lib/nest/engine', '/app/.nest-product':'/var/lib/nest/product', '/app/files':'/var/lib/nest/files' }
mounts={m['Destination']:m['Source'] for m in app['Mounts']}
required=sum(int(subprocess.check_output(['du','-s','-B1',mounts[p]]).split()[0]) for p in pairs)
assert shutil.disk_usage('/var/lib/nest').free > required + 1024**3, 'Insufficient space for full runtime copy'
for source,target in pairs.items():
    subprocess.run(['rsync','-aH',mounts[source]+'/',target+'/'],check=True)
    delta=subprocess.check_output(['rsync','-aHnci','--delete',mounts[source]+'/',target+'/'])
    assert not delta, 'Runtime copy verification failed'
for m in rows[1]['Mounts']:
    if m['Destination'] in ('/data','/config'):
        target='/var/lib/nest-caddy/'+('data' if m['Destination']=='/data' else 'config')
        subprocess.run(['rsync','-aH',m['Source']+'/',target+'/'],check=True)
subprocess.run(['docker','cp',app['Id']+':/home/node/.','/home/node/'],check=True)
PYCODE
  chown -R node:node /var/lib/nest /home/node
  chown -R caddy:caddy /var/lib/nest-caddy
  if [[ -z $env_file ]]; then
    "$node_dir/bin/node" --input-type=module - "$backup/docker.json" "$backup/import.env" <<'JSCODE'
import {readFileSync,writeFileSync} from 'node:fs'; import {parseEnv} from 'node:util';
const rows=JSON.parse(readFileSync(process.argv[2],'utf8')); const entries=rows[0].Config.Env.map(v=>[v.slice(0,v.indexOf('=')),v.slice(v.indexOf('=')+1)]);
const lines=entries.map(([k,v])=>{if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw Error('Invalid environment key');const q=["'",'"','`'].find(q=>!v.includes(q));if(!q) throw Error('Cannot serialize environment safely');return k+'='+q+v+q;});
const contents=lines.join('\n')+'\n'; const parsed=parseEnv(contents);if(entries.some(([k,v])=>parsed[k]!==v)) throw Error('Environment round-trip failed');writeFileSync(process.argv[3],contents,{mode:0o600});
JSCODE
    env_file="$backup/import.env"
  fi
fi
activation snapshot "$operation_id"
[[ -z $env_file ]] || install -m 600 -o node -g node "$env_file" /etc/nest/runtime.env
# Persisted opt-in lets the restricted controller use the same installer path.
livekit_opt_in=$("$node_dir/bin/node" --input-type=module -e 'import {parseEnv} from "node:util"; import {readFileSync} from "node:fs"; console.log(parseEnv(readFileSync("/etc/nest/runtime.env","utf8")).NEST_ENABLE_LIVEKIT === "1" ? "1" : "0")')
if [[ $livekit_opt_in == 1 ]]; then enable_livekit=1; fi
if [[ $tls_proxy == 1 && ( $enable_livekit == 1 || -f /etc/nest/livekit-enabled ) ]]; then
  echo 'LiveKit needs direct public ports; it is unavailable with --tls-proxy.' >&2; false
fi
if [[ $enable_livekit == 1 || -f /etc/nest/livekit-enabled ]]; then
  "$node_dir/bin/node" "$release/deploy/native/configure-livekit.mjs" /etc/nest "$domain"
  chown root:nest-livekit /etc/nest/livekit.yaml
  chmod 640 /etc/nest/livekit.yaml
  chmod 600 /etc/nest/runtime.env
  if [[ $domain != http://127.0.0.1:* ]] && command -v ufw >/dev/null && ufw status | head -1 | grep -q '^Status: active'; then
    ufw allow 8443/tcp >/dev/null
    ufw allow 7881/tcp >/dev/null
    ufw allow 7882/udp >/dev/null
  fi
fi
case $runner_mode in
  pause-runner) install -m 600 /dev/null /etc/nest/runner-paused;;
  resume-runner) rm -f /etc/nest/runner-paused;;
esac
# Parse without logging any values. Keys that change state roots require explicit migration.
"$node_dir/bin/node" --env-file=/etc/nest/runtime.env --input-type=module <<'JS'
import {parseEnv} from 'node:util'; import {readFileSync} from 'node:fs';
const e=parseEnv(readFileSync('/etc/nest/runtime.env','utf8'));
for(const k of ['NEST_MASTER_KEY','NEST_RUNNER_TOKEN']) if(!e[k]) throw Error('Required configuration missing: '+k);
for(const [k,v] of Object.entries({NEST_ENGINE_DATA_DIR:'.nest-data',NEST_ENGINE_DB_FILE:'nest.sqlite',NEST_PRODUCT_DB_PATH:'.nest-product/nest.sqlite'}))
  if(e[k] && e[k]!==v && e[k]!=='/app/'+v) throw Error('Explicit data migration required for '+k);
JS
ln -sfn "$node_dir" /opt/nest/node
ln -sfn "$caddy_dir" /opt/nest/caddy
ln -sfn "$livekit_dir" /opt/nest/livekit
for tool in node npm npx; do ln -sfn "/opt/nest/node/bin/$tool" "/usr/local/bin/$tool"; done
ln -sfn "$release" /app
# Exercise the actual stable entrypoint. With no request it must reject input;
# silent exit zero means the bridge's main function never ran (symlink drift).
if runuser -u node -- env -i "$node_dir/bin/node" /app/deploy/nestsystem-bridge.mjs > "$work/bridge-entry-check" 2>&1; then
  echo 'NestSystem bridge did not execute its entrypoint.' >&2; false
fi
grep -q 'Missing Nest session or message' "$work/bridge-entry-check"
# Restore durable home/tool access used by existing saved wrapped-agent commands.
if [[ -f /var/lib/nest/engine/codex-home/gitconfig ]]; then ln -sfn /app/.nest-data/codex-home/gitconfig /home/node/.gitconfig; fi
for tool in codex claude; do
  ln -sfn "$release/deploy/native/agent-clis/node_modules/.bin/$tool" "/usr/local/bin/$tool"
done
install -m 644 "$release/deploy/native/Caddyfile" /etc/nest/Caddyfile
site=$domain
if [[ $tls_proxy == 1 ]]; then
  site='http://:80'
  install -m 644 /dev/null /etc/nest/tls-proxy
fi
printf 'NEST_DOMAIN=%s\n' "$site" > /etc/nest/host.env
chmod 644 /etc/nest/host.env
install -m 644 "$release"/deploy/native/systemd/* /etc/systemd/system/
NEST_DOMAIN="$site" "$caddy_dir/caddy" validate --config /etc/nest/Caddyfile --adapter caddyfile >/dev/null
systemd-analyze verify "$release"/deploy/native/systemd/*.service
systemctl daemon-reload
systemctl reset-failed nest-engine nest-api nest-runner nest-caddy 2>/dev/null || true
activation readiness "$operation_id"
systemctl start nest-engine nest-api
for attempt in $(seq 1 60); do
  if curl --fail --silent --max-time 2 http://127.0.0.1:8787/health >/dev/null; then break; fi
  sleep 1
done
curl --fail --silent --show-error --max-time 5 http://127.0.0.1:8787/health >/dev/null
systemctl is-active --quiet nest-engine nest-api
python3 - "$backup/google-sign-in.json" <<'PY'
import json,pathlib,sys,urllib.request
previous=json.loads(pathlib.Path(sys.argv[1]).read_text())
if previous.get('enabled'):
    with urllib.request.urlopen('http://127.0.0.1:8787/api/auth/google/config',timeout=5) as response:
        current=json.load(response)
    if not current.get('enabled') or current.get('allowedDomain')!=previous.get('allowedDomain'):
        raise SystemExit('Google sign-in regressed during activation; restoring the previous release/configuration.')
PY
# Before live traffic or work, check denial without writing through ingress.
demo_status=$(curl --silent --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/demo/not-real || true)
if [[ $demo_status != 401 ]]; then
  echo "Readiness: anonymous /demo/not-real returned HTTP ${demo_status:-none}; expected 401." >&2
  false
fi
runner_before=0
if [[ ! -f /etc/nest/runner-paused ]]; then runner_before=$(runner_probe runner-baseline); fi
install -m 755 "$release/deploy/devops/nest-watchdog.py" /usr/local/lib/nest-watchdog.py
tls_proxy_json=false; if [[ $tls_proxy == 1 ]]; then tls_proxy_json=true; fi
printf '{"commit":"%s","domain":"%s","tlsProxy":%s}\n' "$sha" "$domain" "$tls_proxy_json" > /etc/nest/native.json
sync -f /opt/nest /var/lib/nest /etc/nest /etc/systemd/system /
# The durable cutoff precedes every service able to accept live work/traffic.
activation cutoff "$operation_id"
systemctl enable nest-engine nest-api nest-runner nest-caddy >/dev/null
if [[ -f /etc/nest/livekit-enabled ]]; then
  systemctl enable --now nest-livekit >/dev/null
  curl --fail --silent --show-error --max-time 3 --retry 20 --retry-all-errors --retry-delay 1 --output /dev/null http://127.0.0.1:7880/
fi
if [[ ! -f /etc/nest/runner-paused ]]; then
  runner_started=$(date +%s%3N)
  systemctl start nest-runner
  runner_probe runner-wait "$runner_before" "$runner_started"
  systemctl is-active --quiet nest-runner
else
  if systemctl is-active --quiet nest-runner; then false; fi
  echo 'Runner remains intentionally paused; agent execution/heartbeat is not claimed.'
fi
systemctl start nest-caddy
# Behind --tls-proxy the public URL may be login-gated by the proxy; check Caddy itself.
if [[ $tls_proxy == 1 ]]; then base=http://127.0.0.1; elif [[ $domain == http://* ]]; then base=$domain; else base="https://$domain"; fi
for path in /health / /admin/; do
  curl --fail --silent --show-error --max-time 5 --retry 4 --retry-all-errors --retry-delay 1 --output /dev/null "$base$path"
done
systemctl enable --now nest-native-watchdog.timer >/dev/null
activation verify "$operation_id"
if [[ -z $managed_operation ]]; then activation clear "$operation_id"; fi
trap - ERR TERM
# Cleanup is post-commit maintenance: a failure must never roll back live writes.
python3 "$root/deploy/native/storage.py" prune || echo 'WARNING: old release cleanup failed; operator review required' >&2
printf 'Native Nest active: %s. Offline database/config backup: %s\n' "$sha" "$backup"
