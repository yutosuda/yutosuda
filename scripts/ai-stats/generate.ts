import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aggregateStats } from "./aggregator.ts";
import { collectAntigravity } from "./collectors/antigravity.ts";
import { collectClaudeCode } from "./collectors/claude.ts";
import { collectCodex } from "./collectors/codex.ts";
import { collectGitHubCommits } from "./collectors/github.ts";
import { collectOpenCode } from "./collectors/opencode.ts";
import { renderHeatmapSvg } from "./svg/heatmap.ts";
import { renderWeekSvg } from "./svg/week.ts";
import type { StatsConfig, UsageEvent } from "./types.ts";
import { formatCompactNumber, formatPercent } from "./utils.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const assetsDir = path.join(repoRoot, "assets");
const configPath = path.join(__dirname, "config.json");

function parseArgs(argv: string[]) {
  return {
    preview: argv.includes("--preview"),
    json: argv.includes("--json"),
    skipGithub: argv.includes("--skip-github"),
  };
}

function buildPreviewHtml(
  heatmapDark: string,
  heatmapLight: string,
  weekDark: string,
  weekLight: string,
): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>GitHub Profile AI Activity Cards Preview</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
    background: transparent;
    color: var(--foreground, #e6edf3);
  }
  .tabs {
    display: flex;
    gap: 8px;
    margin-bottom: 12px;
  }
  .tab {
    border: 1px solid var(--border, #30363d);
    background: var(--secondary, #161b22);
    color: var(--foreground, #e6edf3);
    padding: 6px 14px;
    border-radius: 8px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .tab.active {
    background: var(--primary, #2563eb);
    color: var(--primary-foreground, #ffffff);
    border-color: transparent;
  }
  .canvas {
    border-radius: 12px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    align-items: center;
  }
  .canvas.dark { background: #010409; }
  .canvas.light { background: #f0f3f6; }
  .canvas svg {
    max-width: 100%;
    height: auto;
    display: block;
  }
  .section-label {
    width: 100%;
    max-width: 724px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    opacity: 0.7;
  }
  .canvas.dark .section-label { color: #8b949e; }
  .canvas.light .section-label { color: #57606a; }
  .hidden { display: none; }
</style>
</head>
<body>
  <div class="tabs">
    <button class="tab active" data-mode="dark">Dark Mode</button>
    <button class="tab" data-mode="light">Light Mode</button>
    <button class="tab" data-mode="both">Both</button>
  </div>

  <div id="view-dark" class="canvas dark">
    <div class="section-label">GitHub Dark Theme Preview</div>
    ${heatmapDark}
    ${weekDark}
  </div>

  <div id="view-light" class="canvas light hidden" style="margin-top: 16px;">
    <div class="section-label">GitHub Light Theme Preview</div>
    ${heatmapLight}
    ${weekLight}
  </div>

  <script>
    const tabs = document.querySelectorAll('.tab');
    const darkEl = document.getElementById('view-dark');
    const lightEl = document.getElementById('view-light');
    tabs.forEach((btn) => {
      btn.addEventListener('click', () => {
        tabs.forEach((t) => t.classList.remove('active'));
        btn.classList.add('active');
        const mode = btn.dataset.mode;
        darkEl.classList.toggle('hidden', mode === 'light');
        lightEl.classList.toggle('hidden', mode === 'dark');
      });
    });
  </script>
</body>
</html>
`;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const config = JSON.parse(fs.readFileSync(configPath, "utf8")) as StatsConfig;

  const t0 = Date.now();
  const events: UsageEvent[] = [];

  if (config.sources.claudeCode) {
    events.push(...collectClaudeCode(config.timeZone));
  }
  if (config.sources.antigravity) {
    events.push(...collectAntigravity(config.timeZone));
  }
  if (config.sources.opencode) {
    events.push(...collectOpenCode(config.timeZone));
  }
  if (config.sources.codex) {
    events.push(...collectCodex(config.timeZone));
  }

  const commitsByDay = args.skipGithub ? {} : collectGitHubCommits(config.githubUser);
  const stats = aggregateStats(events, commitsByDay, config);

  fs.mkdirSync(assetsDir, { recursive: true });

  const heatmapDark = renderHeatmapSvg(stats, "dark");
  const heatmapLight = renderHeatmapSvg(stats, "light");
  const weekDark = renderWeekSvg(stats, "dark");
  const weekLight = renderWeekSvg(stats, "light");

  const outputs = [
    ["model-heatmap-dark.svg", heatmapDark],
    ["model-heatmap-light.svg", heatmapLight],
    ["week-dark.svg", weekDark],
    ["week-light.svg", weekLight],
  ] as const;

  for (const [name, svg] of outputs) {
    fs.writeFileSync(path.join(assetsDir, name), svg, "utf8");
  }

  if (args.preview) {
    const previewPath = path.join(__dirname, "preview.html");
    fs.writeFileSync(
      previewPath,
      buildPreviewHtml(heatmapDark, heatmapLight, weekDark, weekLight),
      "utf8",
    );
    console.log(`Preview written to ${previewPath}`);
  }

  if (args.json) {
    // Emit privacy-safe aggregated summary only
    const safeSummary = {
      generatedAt: stats.generatedAt,
      today: stats.today,
      range: { startDay: stats.startDay, endDay: stats.endDay, weeks: stats.weeksCount },
      totals: {
        tokens: stats.totalTokens,
        turns: stats.totalTurns,
        activeDays: stats.activeDays,
        modelsUsed: stats.modelsUsed,
      },
      sources: stats.sourceCounts,
      groups: stats.groups.map((g) => ({
        id: g.id,
        label: g.label,
        tokens: g.tokens.total,
        turns: g.tokens.turns,
        share: g.share,
        topDays: g.topDays,
      })),
      week: stats.week,
    };
    console.log(JSON.stringify(safeSummary, null, 2));
    return;
  }

  const elapsedMs = Date.now() - t0;
  console.log(`Generated 4 SVGs in ${elapsedMs}ms (${stats.startDay} .. ${stats.endDay}, ${stats.weeksCount} weeks)`);
  console.log(
    `Totals: ${formatCompactNumber(stats.totalTokens)} tokens | ${stats.totalTurns.toLocaleString("en-US")} turns | ${stats.activeDays} active days | ${stats.modelsUsed} model groups`,
  );
  console.log(
    `Last 7d: ${formatCompactNumber(stats.week.tokens7d)} tokens (${formatCompactNumber(stats.week.todayTokens)} today) | ${stats.week.commits7d} commits (${stats.week.todayCommits} today)`,
  );
  console.log("Sources:");
  for (const [src, sc] of Object.entries(stats.sourceCounts)) {
    console.log(`  - ${src}: ${formatCompactNumber(sc.tokens)} tokens (${sc.turns.toLocaleString("en-US")} turns)`);
  }
  console.log("Top models:");
  for (const g of stats.groups.slice(0, 8)) {
    console.log(
      `  - ${g.label.padEnd(18)} ${formatCompactNumber(g.tokens.total).padStart(8)} (${formatPercent(g.share).padStart(6)}, ${g.topDays} top days)`,
    );
  }
}

main();
