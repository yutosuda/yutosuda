# GitHub Profile AI Stats Generator

Generates privacy-safe dark/light SVG cards for `README.md` directly from local AI coding logs and GitHub contribution counts (zero servers, zero third-party npm dependencies on Node.js 24+).

## Generated SVGs

- `assets/model-heatmap-dark.svg` / `assets/model-heatmap-light.svg`
  - Model color-coded contribution heatmap (hue = daily top model, shade = daily token volume on a log/quantile scale) + model share legend.
- `assets/week-dark.svg` / `assets/week-light.svg`
  - Last 7 days composite chart: daily GitHub commits (bars) × daily AI tokens (line) + 7D / Today KPIs.

## Privacy

Only aggregated numeric totals are ever read or emitted:

- **Included**: calendar date, normalized model group, token counts (`input` / `output` / `cache`), turn counts, and daily GitHub commit counts.
- **Excluded**: prompts, responses, source code, repository names, and local file paths.

## Data Sources

Enabled/disabled in `config.json` (`sources`):

- **Claude Code**: `~/.claude/projects/**/*.jsonl`
- **Antigravity / Gemini**: `~/.gemini/antigravity/conversations/*.db` and `~/.t3/userdata/providers/antigravity/**/conversations/*.db`
- **OpenCode**: `~/.local/share/opencode/opencode.db`
- **Codex**: `~/.codex/{sessions,archived_sessions}/**/*.jsonl`
- **GitHub Commits**: `gh api graphql` (`contributionsCollection`)

## Manual Usage

```bash
# Generate all 4 SVGs into assets/
node scripts/ai-stats/generate.ts

# Generate SVGs + local interactive preview HTML (gitignored)
node scripts/ai-stats/generate.ts --preview

# Include estimated API cost in the heatmap KPI bar (default: hidden)
SHOW_COST=true node scripts/ai-stats/generate.ts

# Dry-run the sync script (no git commit/push)
bash scripts/ai-stats/sync.sh --dry-run
```

## Model Grouping & Colors

Unknown or newly released models (e.g., future `claude-opus-*`, `gemini-*`, `grok-*`, `qwen-*`, etc.) are automatically normalized into clean display names and assigned deterministic dark/light colors without needing to edit `config.json`.

Edit `scripts/ai-stats/config.json` only if you want to override:

- `modelGroups`: custom regex matchers, display labels, and dark/light colors
- `showCost`: toggle cost KPI (`false` by default; `SHOW_COST=true|false` overrides)
- `minWeeks` / `maxWeeks`: auto-expanding heatmap span (26 to 52 weeks)
- `timeZone`: day boundary timezone (default `Asia/Tokyo`)

## Daily Auto-Update on macOS (`launchd`)

1. Keep a permanent clone of this repository on your Mac (for example `~/dev/personal/yutosuda`).
2. Ensure `gh auth status` and `git push` work from your terminal.
3. Install the daily LaunchAgent (runs at `23:30` local time by default; if the Mac is asleep, macOS runs it upon wake):

```bash
bash scripts/ai-stats/setup-launchd.sh
```

Useful options:

```bash
# Custom time (e.g. 09:00) and run once immediately
bash scripts/ai-stats/setup-launchd.sh --hour 9 --minute 0 --run-now

# Inspect logs
tail -f ~/Library/Logs/ai-stats/stdout.log ~/Library/Logs/ai-stats/stderr.log

# Uninstall
bash scripts/ai-stats/setup-launchd.sh --uninstall
```
