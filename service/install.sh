#!/bin/sh
# Installs Even Keel as a per-user service: a systemd --user unit on Linux, a launchd agent on macOS.
# Run it as the user whose Claude accounts the sessions use, not through sudo. Run it again after
# updating the code: it rebuilds the page and restarts the service.
# PATH and the node binary are taken from this shell: sessions get the same PATH as your terminal.
# The npm package comes built and keeps its data and logs in EVEN_KEEL_DATA, otherwise the platform's data
# folder, since npm replaces the package's folder at every update; a checkout keeps them in itself.
# --machine <connection string> installs a machine of a hub instead: no page is built, and the installation joins the
# hub (even-keel join) before the service is installed; --root <folder> is its folder of projects.
set -eu

machine=
projects=
while [ $# -gt 0 ]; do
  case "$1" in
  --machine | --root)
    if [ $# -lt 2 ] || [ -z "$2" ]; then
      echo "install: $1 needs a value: --machine the connection string the hub issued, --root a folder" >&2
      exit 1
    fi
    if [ "$1" = --machine ]; then machine=$2; else projects=$2; fi
    shift 2
    ;;
  *)
    echo "install: unknown option $1; the options are --machine <connection string> and --root <folder>" >&2
    exit 1
    ;;
  esac
done
if [ -n "$projects" ] && [ -z "$machine" ]; then
  echo "install: --root is the folder of projects of a machine: give --machine <connection string> too" >&2
  exit 1
fi

name=even-keel
label=local.even-keel
root=$(cd "$(dirname "$0")/.." && pwd)
node=$(command -v node) || {
  echo "install: node is not on PATH: Even Keel needs Node.js 24 or newer, from nodejs.org" >&2
  exit 1
}
major=$("$node" -p 'process.versions.node.split(".")[0]' 2>/dev/null) || major=
case "$major" in '' | *[!0-9]*) major=0 ;; esac
if [ "$major" -lt 24 ]; then
  echo "install: Even Keel needs Node.js 24 or newer; this is $("$node" --version). Install it from nodejs.org and run this again" >&2
  exit 1
fi
if [ -n "$machine" ] && ! command -v git >/dev/null 2>&1; then
  echo "install: a machine needs git: it runs the tasks in worktrees of their repositories. Install it and run this again" >&2
  exit 1
fi
# The agent goes into the desktop session's domain, which exists only while the user is signed in there:
# over SSH alone bootstrap fails with "125: Domain does not support specified action". Checked before the build.
domain="gui/$(id -u)"
if [ "$(uname -s)" = Darwin ] && ! launchctl print "$domain" >/dev/null 2>&1; then
  echo "launchd has no desktop session ($domain) for $(id -un): sign in to the desktop of this user, at the screen or through Screen Sharing, and run this again. The agent runs until the user signs out." >&2
  exit 1
fi

cd "$root"
if [ -f "$root/src/main.ts" ]; then
  data=
  logs="$root/logs"
  npm install --no-audit --no-fund
  # A machine has no page: the server's code is enough.
  if [ -n "$machine" ]; then npm run build:machine; else npm run build; fi
else
  case "$(uname -s)" in
  Darwin) data="${EVEN_KEEL_DATA:-$HOME/Library/Application Support/even-keel}" ;;
  *) data="${EVEN_KEEL_DATA:-${XDG_DATA_HOME:-$HOME/.local/share}/even-keel}" ;;
  esac
  logs="$data/logs"
fi

# Joined before anything is installed: a join refused leaves the service as it was. Run again with the same string, the
# join says it is joined already and the install goes on.
check_flags=
if [ -n "$machine" ]; then
  set -- join "$machine"
  if [ -n "$projects" ]; then set -- "$@" --root "$projects"; fi
  joined=0
  if [ -n "$data" ]; then
    EVEN_KEEL_DATA=$data "$node" "$root/dist/src/cli.js" "$@" || joined=$?
  else
    "$node" "$root/dist/src/cli.js" "$@" || joined=$?
  fi
  if [ "$joined" -ne 0 ]; then
    echo "install: not joined, so the service is left as it was" >&2
    exit 1
  fi
  check_flags=--machine
fi

# Without a systemd user manager (a container, WSL without systemd, OpenRC or runit) there is nothing to install into:
# no unit is written, and the exit code 3 (noServiceManagerCode of src/cli-args.ts) tells the CLI this is explained.
if [ "$(uname -s)" = Linux ] && ! systemctl --user show-environment >/dev/null 2>&1; then
  user=$(id -un)
  if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
    echo "install: systemd runs here, but $user has no systemd user session in this shell, so Even Keel is not installed as a service. Sign in as $user directly (a desktop or SSH login, not su or sudo) and run this again." >&2
  else
    echo "install: systemd does not run here, so Even Keel is not installed as a service." >&2
    # Not /proc/version: Docker Desktop's containers run on the WSL kernel too.
    if [ -n "${WSL_DISTRO_NAME:-}" ] || [ -e /proc/sys/fs/binfmt_misc/WSLInterop ]; then
      echo "On WSL, turn systemd on: add the lines [boot] and systemd=true to /etc/wsl.conf, run wsl --shutdown in Windows, open WSL again and run this again." >&2
    fi
  fi
  if [ -z "$data" ]; then
    echo "To run Even Keel without a service: npm start in $root, in a terminal or under your own process manager." >&2
  else
    echo "To run Even Keel without a service: even-keel in a terminal, or under your own process manager." >&2
  fi
  exit 3
fi
mkdir -p "$logs"

# systemd expands % specifiers in unit files.
unit_value() { printf '%s' "$1" | sed 's/%/%%/g'; }
xml_value() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

# Keep the readiness probe and the installed service on the same address; .env remains the default.
unit_listen=
plist_listen=
for listen_key in EVEN_KEEL_HOST EVEN_KEEL_PORT; do
  if listen_value=$(printenv "$listen_key"); then
    unit_listen="$unit_listen
Environment=\"$listen_key=$(unit_value "$listen_value" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')\""
    plist_listen="$plist_listen
    <key>$listen_key</key>
    <string>$(xml_value "$listen_value")</string>"
  fi
done

if [ -z "$data" ]; then
  exec_args='--import tsx src/main.ts'
  unit_data=
  plist_args='    <string>--import</string>
    <string>tsx</string>
    <string>src/main.ts</string>'
  plist_data=
else
  exec_args=dist/src/main.js
  unit_data="Environment=\"EVEN_KEEL_DATA=$(unit_value "$data")\""
  plist_args='    <string>dist/src/main.js</string>'
  plist_data="    <key>EVEN_KEEL_DATA</key>
    <string>$(xml_value "$data")</string>"
fi

case "$(uname -s)" in
Linux)
  units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  mkdir -p "$units"
  # KillMode=process: stopping the service leaves the claude daemon and its background sessions running.
  # OOMPolicy=continue: they stay in the unit's cgroup, and a test the kernel kills for memory must not stop the service.
  cat >"$units/$name.service" <<EOF
[Unit]
Description=Even Keel
After=network-online.target

[Service]
WorkingDirectory=$(unit_value "$root")
ExecStart="$(unit_value "$node")" $exec_args
Environment="PATH=$(unit_value "$PATH")"
$unit_data
$unit_listen
Restart=always
RestartSec=10
KillMode=process
OOMPolicy=continue

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable "$name.service"
  if ! systemctl --user restart "$name.service"; then
    "$node" "$root/dist/src/service/install-check.js" linux "$name.service" '' --failed
    exit 1
  fi
  # shellcheck disable=SC2086 # empty for a hub
  "$node" "$root/dist/src/service/install-check.js" linux "$name.service" '' $check_flags
  echo "Service $name started. Log: journalctl --user -u $name -f"
  if [ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null)" != yes ]; then
    echo "It stops when you log out. To keep it running: loginctl enable-linger $(id -un)"
  fi
  ;;
Darwin)
  agents="$HOME/Library/LaunchAgents"
  plist="$agents/$label.plist"
  log="$logs/even-keel.log"
  mkdir -p "$agents"
  # AbandonProcessGroup: stopping the agent leaves the claude daemon and its background sessions running.
  cat >"$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml_value "$node")</string>
$plist_args
  </array>
  <key>WorkingDirectory</key>
  <string>$(xml_value "$root")</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$(xml_value "$PATH")</string>
$plist_data
$plist_listen
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>AbandonProcessGroup</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$(xml_value "$log")</string>
  <key>StandardErrorPath</key>
  <string>$(xml_value "$log")</string>
</dict>
</plist>
EOF
  launchctl bootout "$domain/$label" 2>/dev/null || true
  tries=0
  while launchctl print "$domain/$label" >/dev/null 2>&1 && [ "$tries" -lt 20 ]; do
    sleep 0.5
    tries=$((tries + 1))
  done
  if ! launchctl bootstrap "$domain" "$plist"; then
    "$node" "$root/dist/src/service/install-check.js" darwin "$domain/$label" "$log" --failed
    exit 1
  fi
  # shellcheck disable=SC2086 # empty for a hub
  "$node" "$root/dist/src/service/install-check.js" darwin "$domain/$label" "$log" $check_flags
  echo "Agent $label started. Log: $log"
  ;;
*)
  echo "install: $(uname -s) is not supported here; on Windows use service/install.ps1, elsewhere run npm start" >&2
  exit 1
  ;;
esac
