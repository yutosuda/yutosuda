#!/usr/bin/env bash
set -euo pipefail

# Render and install the macOS launchd agent for daily AI stats SVG updates.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
TEMPLATE_PATH="${SCRIPT_DIR}/launchd/com.yutosuda.ai-stats.plist.template"
SYNC_SCRIPT="${SCRIPT_DIR}/sync.sh"

LABEL="com.yutosuda.ai-stats"
LAUNCH_AGENTS_DIR="${HOME}/Library/LaunchAgents"
PLIST_PATH="${LAUNCH_AGENTS_DIR}/${LABEL}.plist"
LOG_DIR="${HOME}/Library/Logs/ai-stats"

HOUR=23
MINUTE=30
UNINSTALL=false
RUN_NOW=false
FORCE=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --hour)
      HOUR="${2:?--hour requires a value (0-23)}"
      shift 2
      ;;
    --minute)
      MINUTE="${2:?--minute requires a value (0-59)}"
      shift 2
      ;;
    --uninstall)
      UNINSTALL=true
      shift
      ;;
    --run-now)
      RUN_NOW=true
      shift
      ;;
    --force)
      FORCE=true
      shift
      ;;
    -h|--help)
      cat <<'EOF'
Usage: setup-launchd.sh [options]

Options:
  --hour <0-23>     Daily run hour in local time (default: 23)
  --minute <0-59>   Daily run minute (default: 30)
  --run-now         Trigger one immediate run after installing
  --uninstall       Unload and remove the LaunchAgent plist
  --force           Allow installing even from a temporary/scratch path
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

UID_NUM="$(id -u)"

if [[ "$UNINSTALL" == "true" ]]; then
  launchctl bootout "gui/${UID_NUM}" "$PLIST_PATH" 2>/dev/null || true
  rm -f "$PLIST_PATH"
  echo "Uninstalled ${LABEL} (${PLIST_PATH})."
  exit 0
fi

if [[ "$FORCE" == "false" && ( "$REPO_DIR" == *"/.t3/scratch/"* || "$REPO_DIR" == "/tmp/"* || "$REPO_DIR" == "/var/folders/"* ) ]]; then
  cat >&2 <<EOF
Refusing to install launchd pointing to a temporary directory:
  ${REPO_DIR}

Clone the repository to a permanent location first (e.g. ~/dev/personal/yutosuda),
then run:
  bash scripts/ai-stats/setup-launchd.sh

Pass --force to override.
EOF
  exit 1
fi

if [[ ! -f "$TEMPLATE_PATH" ]]; then
  echo "Template not found: $TEMPLATE_PATH" >&2
  exit 1
fi

chmod +x "$SYNC_SCRIPT"
mkdir -p "$LAUNCH_AGENTS_DIR" "$LOG_DIR"

NODE_BIN_DIR="$(dirname "$(command -v node)")"
GH_BIN_DIR="$(dirname "$(command -v gh 2>/dev/null || echo /opt/homebrew/bin/gh)")"
RUNTIME_PATH="${NODE_BIN_DIR}:${GH_BIN_DIR}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

# Render template safely via Node (no sed delimiter / XML escaping pitfalls)
node -e '
const fs = require("node:fs");
const [templatePath, outPath, label, repoDir, syncScript, homeDir, pathVal, logDir, hour, minute] = process.argv.slice(1);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
let xml = fs.readFileSync(templatePath, "utf8");
const vars = {
  __LABEL__: label,
  __REPO_DIR__: repoDir,
  __SYNC_SCRIPT__: syncScript,
  __HOME__: homeDir,
  __PATH__: pathVal,
  __LOG_DIR__: logDir,
  __HOUR__: String(Number(hour)),
  __MINUTE__: String(Number(minute)),
};
for (const [k, v] of Object.entries(vars)) {
  xml = xml.replaceAll(k, esc(v));
}
fs.writeFileSync(outPath, xml, "utf8");
' "$TEMPLATE_PATH" "$PLIST_PATH" "$LABEL" "$REPO_DIR" "$SYNC_SCRIPT" "$HOME" "$RUNTIME_PATH" "$LOG_DIR" "$HOUR" "$MINUTE"

plutil -lint "$PLIST_PATH" >/dev/null

launchctl bootout "gui/${UID_NUM}" "$PLIST_PATH" 2>/dev/null || true
launchctl bootstrap "gui/${UID_NUM}" "$PLIST_PATH"

printf 'Installed %s\n' "$PLIST_PATH"
printf '  Schedule: daily at %02d:%02d (local time)\n' "$HOUR" "$MINUTE"
printf '  Repo:     %s\n' "$REPO_DIR"
printf '  Logs:     %s/{stdout,stderr}.log\n' "$LOG_DIR"

if [[ "$RUN_NOW" == "true" ]]; then
  echo "Triggering immediate run..."
  launchctl kickstart -k "gui/${UID_NUM}/${LABEL}"
fi
