#!/bin/sh
set -eu

CONDUIT_URL=""
CONDUIT_TOKEN=""
CONDUIT_LABELS=""
INSTALL_DIR="${HOME}/.conduit-agent"
FOREGROUND=0
NODE_VERSION="v22.14.0"

usage() {
  echo "Usage: install.sh --url <CONDUIT_URL> --token <AGENT_TOKEN> [--labels <a,b>] [--dir <path>] [--foreground]" >&2
  exit 1
}

# Parse CLI flags cleanly in pure POSIX sh so the installer works across bash, dash, zsh, and Alpine ash.
# Avoids requiring bash-specific arrays or external getopt utilities during one-line curl installation.
while [ $# -gt 0 ]; do
  case "$1" in
    --url)
      [ $# -ge 2 ] || usage
      CONDUIT_URL="$2"
      shift 2
      ;;
    --token)
      [ $# -ge 2 ] || usage
      CONDUIT_TOKEN="$2"
      shift 2
      ;;
    --labels)
      [ $# -ge 2 ] || usage
      CONDUIT_LABELS="$2"
      shift 2
      ;;
    --dir)
      [ $# -ge 2 ] || usage
      INSTALL_DIR="$2"
      shift 2
      ;;
    --foreground)
      FOREGROUND=1
      shift
      ;;
    -h|--help)
      usage
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage
      ;;
  esac
done

CONDUIT_URL=$(printf '%s' "$CONDUIT_URL" | sed 's:/*$::')
if [ -z "$CONDUIT_URL" ] || [ -z "$CONDUIT_TOKEN" ]; then
  echo "Error: --url and --token are required." >&2
  usage
fi

download_file() {
  src="$1"
  dst="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$src" -o "$dst"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$dst" "$src"
  else
    echo "Error: either curl or wget is required to download Conduit Agent files." >&2
    exit 1
  fi
}

mkdir -p "$INSTALL_DIR" "$INSTALL_DIR/workspaces"
chmod 700 "$INSTALL_DIR"

# Reuse an existing Node 18+ runtime or fetch an isolated portable Node 22 tarball into INSTALL_DIR/node.
# Lets Linux and macOS hosts run the agent natively without Docker or system-wide Node package managers.
resolve_node() {
  if command -v node >/dev/null 2>&1; then
    major=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)
    if [ "$major" -ge 18 ] 2>/dev/null; then
      command -v node
      return 0
    fi
  fi

  local_node="$INSTALL_DIR/node/bin/node"
  if [ -x "$local_node" ]; then
    major=$("$local_node" -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)
    if [ "$major" -ge 18 ] 2>/dev/null; then
      printf '%s\n' "$local_node"
      return 0
    fi
  fi

  os_name=$(uname -s)
  arch_name=$(uname -m)
  case "$os_name" in
    Linux) node_os="linux" ;;
    Darwin) node_os="darwin" ;;
    *)
      echo "Unsupported OS for automatic Node download ($os_name). Please install Node.js 18+ manually." >&2
      exit 1
      ;;
  esac
  case "$arch_name" in
    x86_64|amd64) node_arch="x64" ;;
    aarch64|arm64) node_arch="arm64" ;;
    armv7l) node_arch="armv7l" ;;
    ppc64le) node_arch="ppc64le" ;;
    s390x) node_arch="s390x" ;;
    *)
      echo "Unsupported CPU architecture for automatic Node download ($arch_name). Please install Node.js 18+ manually." >&2
      exit 1
      ;;
  esac

  tarball_url="https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-${node_os}-${node_arch}.tar.gz"
  tmp_tar="${INSTALL_DIR}/node-runtime.tar.gz"
  echo "Node.js 18+ not found; downloading portable Node ${NODE_VERSION} (${node_os}-${node_arch})..." >&2
  download_file "$tarball_url" "$tmp_tar"
  rm -rf "$INSTALL_DIR/node"
  mkdir -p "$INSTALL_DIR/node"
  tar -xzf "$tmp_tar" -C "$INSTALL_DIR/node" --strip-components=1
  rm -f "$tmp_tar"
  printf '%s\n' "$local_node"
}

NODE_BIN=$(resolve_node)
echo "Downloading Conduit agent runtime from ${CONDUIT_URL}..."
download_file "${CONDUIT_URL}/api/agent-runtime/agent.mjs" "${INSTALL_DIR}/agent.mjs"
chmod 700 "${INSTALL_DIR}/agent.mjs"

escape_sq() {
  printf '%s' "$1" | sed "s/'/'\\\\''/g"
}

# Persist connection environment variables with 0600 permissions so the agent token stays owner-readable only.
# Generates a matching run.sh launcher invoked by systemd, launchd, or background daemon startup.
env_file="${INSTALL_DIR}/agent.env"
cat > "$env_file" <<EOF
CONDUIT_URL='$(escape_sq "$CONDUIT_URL")'
CONDUIT_AGENT_TOKEN='$(escape_sq "$CONDUIT_TOKEN")'
CONDUIT_AGENT_LABELS='$(escape_sq "$CONDUIT_LABELS")'
CONDUIT_WORK_DIR='$(escape_sq "$INSTALL_DIR/workspaces")'
EOF
chmod 600 "$env_file"

run_file="${INSTALL_DIR}/run.sh"
cat > "$run_file" <<EOF
#!/bin/sh
set -eu
set -a
. "${env_file}"
set +a
exec "${NODE_BIN}" "${INSTALL_DIR}/agent.mjs"
EOF
chmod 700 "$run_file"

if [ "$FOREGROUND" -eq 1 ]; then
  echo "Starting Conduit Agent in foreground..."
  exec "$run_file"
fi

# Register a user-scoped background service via systemd or launchd when available, falling back to nohup.
# Ensures the agent stays online automatically after terminal disconnect or reboot without requiring root access.
os_name=$(uname -s)
if [ "$os_name" = "Linux" ] && command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  service_dir="${HOME}/.config/systemd/user"
  mkdir -p "$service_dir"
  cat > "${service_dir}/conduit-agent.service" <<EOF
[Unit]
Description=Conduit Build Agent
After=network-online.target

[Service]
Type=simple
ExecStart=${run_file}
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now conduit-agent.service
  echo "Conduit Agent installed and started via systemd user service (conduit-agent.service)."
  echo "Check logs: journalctl --user -u conduit-agent -f"
elif [ "$os_name" = "Darwin" ] && command -v launchctl >/dev/null 2>&1; then
  plist_dir="${HOME}/Library/LaunchAgents"
  mkdir -p "$plist_dir"
  plist_path="${plist_dir}/io.conduit.agent.plist"
  cat > "$plist_path" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>io.conduit.agent</string>
  <key>ProgramArguments</key>
  <array>
    <string>${run_file}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${INSTALL_DIR}/agent.log</string>
  <key>StandardErrorPath</key>
  <string>${INSTALL_DIR}/agent.log</string>
</dict>
</plist>
EOF
  launchctl unload "$plist_path" >/dev/null 2>&1 || true
  launchctl load -w "$plist_path"
  echo "Conduit Agent installed and started via launchd (io.conduit.agent)."
  echo "Logs: ${INSTALL_DIR}/agent.log"
else
  pid_file="${INSTALL_DIR}/agent.pid"
  if [ -f "$pid_file" ]; then
    old_pid=$(cat "$pid_file" 2>/dev/null || true)
    if [ -n "$old_pid" ] && kill -0 "$old_pid" 2>/dev/null; then
      kill "$old_pid" 2>/dev/null || true
      sleep 1
    fi
  fi
  nohup "$run_file" >> "${INSTALL_DIR}/agent.log" 2>&1 &
  echo "$!" > "$pid_file"
  echo "Conduit Agent started in background (PID $(cat "$pid_file"))."
  echo "Logs: ${INSTALL_DIR}/agent.log"
fi
