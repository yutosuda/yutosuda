#!/usr/bin/env bash
set -euo pipefail

# Aggregate local AI coding logs -> generate dark/light SVGs -> commit & push if changed.
# Designed for both manual runs and macOS launchd scheduled execution.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

# Ensure Homebrew / standard binaries are available under launchd's minimal PATH
export PATH="/opt/homebrew/bin:/usr/local/bin:${PATH:-/usr/bin:/bin:/usr/sbin:/sbin}"

DRY_RUN=false
SKIP_PULL=false
BRANCH="${AI_STATS_BRANCH:-main}"
REMOTE="${AI_STATS_REMOTE:-origin}"

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --skip-pull) SKIP_PULL=true ;;
    -h|--help)
      cat <<'EOF'
Usage: sync.sh [--dry-run] [--skip-pull]

Options:
  --dry-run    Generate SVGs and show diff status without committing or pushing
  --skip-pull  Skip initial git pull --rebase before generating SVGs
EOF
      exit 0
      ;;
    *)
      echo "[ai-stats] Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

SVG_FILES=(
  "assets/model-heatmap-dark.svg"
  "assets/model-heatmap-light.svg"
  "assets/week-dark.svg"
  "assets/week-light.svg"
)

log() {
  printf '[ai-stats %s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "[ai-stats] Required command not found in PATH: $1 (PATH=$PATH)" >&2
    exit 1
  fi
}

require_cmd node
require_cmd git

cd "$REPO_ROOT"

if [[ "$DRY_RUN" == "false" && "$SKIP_PULL" == "false" ]]; then
  log "Syncing ${REMOTE}/${BRANCH}..."
  git pull --rebase --autostash "$REMOTE" "$BRANCH"
fi

log "Generating AI activity SVGs..."
node "${SCRIPT_DIR}/generate.ts"

CHANGED="$(git status --porcelain -- "${SVG_FILES[@]}")"
if [[ -z "$CHANGED" ]]; then
  log "No SVG changes detected. Nothing to commit."
  exit 0
fi

if [[ "$DRY_RUN" == "true" ]]; then
  log "Dry run complete. Changed files:"
  printf '%s\n' "$CHANGED"
  exit 0
fi

git add -- "${SVG_FILES[@]}"

if git diff --cached --quiet -- "${SVG_FILES[@]}"; then
  log "No staged SVG diff after git add. Skipping commit."
  exit 0
fi

COMMIT_DATE="$(date '+%Y-%m-%d')"
git commit -m "chore(ai-stats): update AI activity SVGs (${COMMIT_DATE})"

log "Pushing to ${REMOTE}/${BRANCH}..."
if ! git push "$REMOTE" "$BRANCH"; then
  log "Push failed (likely concurrent workflow update). Rebasing and retrying once..."
  git pull --rebase --autostash "$REMOTE" "$BRANCH"
  git push "$REMOTE" "$BRANCH"
fi

log "Done."
