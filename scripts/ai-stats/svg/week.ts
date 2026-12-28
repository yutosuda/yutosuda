import type { AggregatedStats } from "../types.ts";
import type { ThemeMode } from "./heatmap.ts";
import {
  escapeXml,
  formatCompactNumber,
  formatCompactTokensAxis,
} from "../utils.ts";

interface WeekPalette {
  gridLine: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  barFill: string;
  barFillToday: string;
  barLabel: string;
  lineStroke: string;
  dotRing: string;
  deltaUp: string;
  deltaDown: string;
  deltaFlat: string;
  labelPillBg: string;
}

const PALETTES: Record<ThemeMode, WeekPalette> = {
  dark: {
    gridLine: "#21262d",
    textPrimary: "#e6edf3",
    textSecondary: "#9198a1",
    textMuted: "#6e7681",
    barFill: "#238636",
    barFillToday: "#3fb950",
    barLabel: "#7ee787",
    lineStroke: "#f59e0b",
    dotRing: "#0d1117",
    deltaUp: "#3fb950",
    deltaDown: "#f85149",
    deltaFlat: "#8b949e",
    labelPillBg: "rgba(13, 17, 23, 0.86)",
  },
  light: {
    gridLine: "#e2e8f0",
    textPrimary: "#1f2328",
    textSecondary: "#57606a",
    textMuted: "#6e7781",
    barFill: "#40c463",
    barFillToday: "#2da44e",
    barLabel: "#1a7f37",
    lineStroke: "#d97706",
    dotRing: "#ffffff",
    deltaUp: "#1a7f37",
    deltaDown: "#cf222e",
    deltaFlat: "#57606a",
    labelPillBg: "rgba(255, 255, 255, 0.90)",
  },
};

const FONT_SANS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif";
const FONT_MONO =
  "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace";

function niceUpperBound(maxVal: number): number {
  if (maxVal <= 0) return 10;
  const exp = Math.pow(10, Math.floor(Math.log10(maxVal)));
  const norm = maxVal / exp;
  let nice: number;
  if (norm <= 1.2) nice = 1.2;
  else if (norm <= 1.5) nice = 1.5;
  else if (norm <= 2) nice = 2;
  else if (norm <= 2.5) nice = 2.5;
  else if (norm <= 3) nice = 3;
  else if (norm <= 4) nice = 4;
  else if (norm <= 5) nice = 5;
  else if (norm <= 6) nice = 6;
  else if (norm <= 8) nice = 8;
  else nice = 10;
  return Math.ceil(nice * exp);
}

/**
 * Monotone cubic Hermite spline (Fritsch–Carlson) so the token line never
 * overshoots below zero or creates artificial humps between spikes.
 */
function buildMonotonePath(pts: Array<{ x: number; y: number }>): string {
  const n = pts.length;
  if (n === 0) return "";
  if (n === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  if (n === 2) {
    return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`;
  }

  const dx: number[] = [];
  const dy: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1].x - pts[i].x);
    dy.push(pts[i + 1].y - pts[i].y);
    slope.push(dy[i] / (dx[i] || 1));
  }

  const m: number[] = new Array(n).fill(0);
  m[0] = slope[0];
  m[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (slope[i - 1] * slope[i] <= 0) {
      m[i] = 0;
    } else {
      m[i] = (slope[i - 1] + slope[i]) / 2;
    }
  }

  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const a = m[i] / slope[i];
      const b = m[i + 1] / slope[i];
      const s = a * a + b * b;
      if (s > 9) {
        const tau = 3 / Math.sqrt(s);
        m[i] = tau * a * slope[i];
        m[i + 1] = tau * b * slope[i];
      }
    }
  }

  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    const c1x = pts[i].x + h;
    const c1y = pts[i].y + m[i] * h;
    const c2x = pts[i + 1].x - h;
    const c2y = pts[i + 1].y - m[i + 1] * h;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${pts[i + 1].x.toFixed(1)} ${pts[i + 1].y.toFixed(1)}`;
  }
  return d;
}

function formatDeltaBadge(
  current: number,
  prev: number,
  deltaPct: number | null,
  suffix: string,
  palette: WeekPalette,
): { text: string; color: string } {
  if (deltaPct === null || !Number.isFinite(deltaPct) || prev <= 0) {
    return { text: `— ${suffix}`, color: palette.deltaFlat };
  }
  if (deltaPct >= 500) {
    const ratio = current / prev;
    const label = ratio >= 10 ? `${Math.round(ratio)}×` : `${ratio.toFixed(1)}×`;
    return { text: `▲ ${label} ${suffix}`, color: palette.deltaUp };
  }
  const rounded = Math.round(deltaPct);
  if (rounded > 0) {
    return { text: `▲ +${rounded}% ${suffix}`, color: palette.deltaUp };
  }
  if (rounded < 0) {
    return { text: `▼ ${rounded}% ${suffix}`, color: palette.deltaDown };
  }
  return { text: `= 0% ${suffix}`, color: palette.deltaFlat };
}

function formatRatioBadge(
  ratio: number | null,
  palette: WeekPalette,
): { text: string; color: string } {
  if (ratio === null || !Number.isFinite(ratio)) {
    return { text: "— vs 7d avg", color: palette.deltaFlat };
  }
  const color =
    ratio >= 1.1 ? palette.deltaUp : ratio <= 0.7 ? palette.textSecondary : palette.deltaFlat;
  return { text: `${ratio.toFixed(1)}× 7d avg`, color };
}

export function renderWeekSvg(stats: AggregatedStats, theme: ThemeMode): string {
  const palette = PALETTES[theme];
  const W = 724;
  const padX = 0;
  const innerW = W - padX * 2;

  const week = stats.week;
  const days = week.days;

  // Borderless KPI row
  const kpiLabelY = 14;
  const kpiValY = 44;
  const kpiSubY = 61;
  const kpiColW = innerW / 4;

  const tokDelta = formatDeltaBadge(
    week.tokens7d,
    week.tokensPrev7d,
    week.tokensDeltaPct,
    "vs prev 7d",
    palette,
  );
  const tokRatio = formatRatioBadge(week.todayVsAvgRatio, palette);
  const comDelta = formatDeltaBadge(
    week.commits7d,
    week.commitsPrev7d,
    week.commitsDeltaPct,
    "vs prev 7d",
    palette,
  );
  const comRatio = formatRatioBadge(week.todayCommitsVsAvgRatio, palette);

  const kpis = [
    { label: "7D TOKENS", value: formatCompactNumber(week.tokens7d), sub: tokDelta },
    { label: "TODAY", value: formatCompactNumber(week.todayTokens), sub: tokRatio },
    {
      label: "7D COMMITS",
      value: week.commits7d.toLocaleString("en-US"),
      sub: comDelta,
    },
    {
      label: "TODAY",
      value: week.todayCommits.toLocaleString("en-US"),
      sub: comRatio,
    },
  ];

  // Borderless chart geometry
  const axisHeaderY = 90;
  const plotLeft = padX + 34;
  const plotRight = padX + innerW - 38;
  const plotW = plotRight - plotLeft;
  const plotTop = axisHeaderY + 18;
  const plotH = 142;
  const plotBottom = plotTop + plotH;
  const legY = plotBottom + 44;
  const H = legY + 6;

  // Left Y axis (Commits - linear)
  const maxCommitsRaw = Math.max(...days.map((d) => d.commits), 0);
  const maxCommits = niceUpperBound(Math.max(4, maxCommitsRaw));

  // Right Y axis (Tokens - auto log10 with clean power-of-10 ticks)
  const posTokens = days.map((d) => d.tokens).filter((v) => v > 0);
  const maxTokRaw = Math.max(...posTokens, 0);
  const minPosTok = posTokens.length > 0 ? Math.min(...posTokens) : 0;
  const useLogScale = posTokens.length >= 2 && maxTokRaw / Math.max(1, minPosTok) >= 12;

  let logMin = 4; // 10K
  let logMax = 10; // 10B
  if (useLogScale) {
    logMax = Math.ceil(Math.log10(maxTokRaw));
    const rawMin = Math.max(2, Math.floor(Math.log10(minPosTok)) - 1);
    let span = Math.max(3, logMax - rawMin);
    span = Math.ceil(span / 3) * 3;
    logMin = logMax - span;
  }
  const linearMaxTok = niceUpperBound(Math.max(1000, maxTokRaw));

  const mapCommitY = (c: number): number =>
    plotBottom - (Math.max(0, c) / maxCommits) * plotH;

  const mapTokenY = (t: number): number => {
    if (t <= 0) return plotBottom;
    if (useLogScale) {
      const lv = Math.log10(Math.max(1, t));
      const norm = Math.max(0, Math.min(1, (lv - logMin) / (logMax - logMin)));
      return plotBottom - norm * plotH;
    }
    return plotBottom - (t / linearMaxTok) * plotH;
  };

  // Compute day X coordinates
  const slotW = plotW / Math.max(1, days.length);
  const barW = Math.min(44, slotW * 0.48);

  const pts = days.map((d, i) => {
    const cx = plotLeft + slotW * (i + 0.5);
    const barY = mapCommitY(d.commits);
    const tokY = mapTokenY(d.tokens);
    return {
      ...d,
      cx,
      barY,
      tokY,
      isToday: i === days.length - 1,
    };
  });

  const linePath = buildMonotonePath(pts.map((p) => ({ x: p.cx, y: p.tokY })));
  const areaPath =
    pts.length > 0
      ? `${linePath} L ${pts[pts.length - 1].cx.toFixed(1)} ${plotBottom.toFixed(1)} L ${pts[0].cx.toFixed(1)} ${plotBottom.toFixed(1)} Z`
      : "";

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Last 7 Days Commits and AI Token Usage">`,
  );
  parts.push(`<defs>
  <linearGradient id="token-area-grad-${theme}" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="${palette.lineStroke}" stop-opacity="${theme === "dark" ? "0.22" : "0.16"}" />
    <stop offset="100%" stop-color="${palette.lineStroke}" stop-opacity="0.0" />
  </linearGradient>
</defs>`);

  // Borderless KPI row
  kpis.forEach((k, i) => {
    const x = padX + i * kpiColW;
    parts.push(
      `<text x="${x.toFixed(1)}" y="${kpiLabelY}" font-family="${FONT_SANS}" font-size="10.5" font-weight="600" letter-spacing="0.08em" fill="${palette.textMuted}">${escapeXml(k.label)}</text>`,
    );
    parts.push(
      `<text x="${x.toFixed(1)}" y="${kpiValY}" font-family="${FONT_SANS}" font-size="26" font-weight="700" letter-spacing="-0.02em" fill="${palette.textPrimary}">${escapeXml(k.value)}</text>`,
    );
    parts.push(
      `<text x="${x.toFixed(1)}" y="${kpiSubY}" font-family="${FONT_MONO}" font-size="10" font-weight="600" fill="${k.sub.color}">${escapeXml(k.sub.text)}</text>`,
    );
  });

  // Axis unit headers
  parts.push(
    `<text x="${padX}" y="${axisHeaderY}" text-anchor="start" font-family="${FONT_MONO}" font-size="9" font-weight="600" letter-spacing="0.06em" fill="${palette.barLabel}">COMMITS</text>`,
  );
  parts.push(
    `<text x="${W - padX}" y="${axisHeaderY}" text-anchor="end" font-family="${FONT_MONO}" font-size="9" font-weight="600" letter-spacing="0.06em" fill="${palette.lineStroke}">TOKENS${useLogScale ? " (LOG)" : ""}</text>`,
  );

  // Horizontal grid lines + Left & Right Y ticks (4 steps: 0, 1/3, 2/3, 1)
  const ticks = [0, 1 / 3, 2 / 3, 1];
  for (const frac of ticks) {
    const y = plotBottom - frac * plotH;
    parts.push(
      `<line x1="${plotLeft}" y1="${y.toFixed(1)}" x2="${plotRight}" y2="${y.toFixed(1)}" stroke="${palette.gridLine}" stroke-width="1"${
        frac > 0 ? ' stroke-dasharray="3 3"' : ""
      } />`,
    );

    const cTick = Math.round(maxCommits * frac);
    parts.push(
      `<text x="${plotLeft - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-family="${FONT_MONO}" font-size="9.5" fill="${palette.textMuted}">${cTick}</text>`,
    );

    const tVal =
      frac === 0
        ? 0
        : useLogScale
          ? Math.pow(10, logMin + frac * (logMax - logMin))
          : linearMaxTok * frac;
    parts.push(
      `<text x="${plotRight + 8}" y="${(y + 3).toFixed(1)}" text-anchor="start" font-family="${FONT_MONO}" font-size="9.5" fill="${palette.textMuted}">${formatCompactTokensAxis(tVal)}</text>`,
    );
  }

  // Commit bars
  for (const p of pts) {
    const h = Math.max(0, plotBottom - p.barY);
    if (h > 0) {
      const fill = p.isToday ? palette.barFillToday : palette.barFill;
      const opacity = p.isToday ? "0.68" : "0.38";
      const bx = p.cx - barW / 2;
      parts.push(
        `<rect x="${bx.toFixed(1)}" y="${p.barY.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="${fill}" fill-opacity="${opacity}"><title>${escapeXml(p.day)}: ${p.commits} commits</title></rect>`,
      );
    }
  }

  // Token area + smooth monotone line
  if (areaPath) {
    parts.push(`<path d="${areaPath}" fill="url(#token-area-grad-${theme})" />`);
  }
  if (linePath) {
    parts.push(
      `<path d="${linePath}" fill="none" stroke="${palette.lineStroke}" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" />`,
    );
  }

  // Data points + non-overlapping labels
  for (const p of pts) {
    if (p.commits > 0) {
      const barH = plotBottom - p.barY;
      let commitLabelY = barH >= 20 ? p.barY + 13 : p.barY - 5;
      if (Math.abs(commitLabelY - p.tokY) < 13) {
        commitLabelY = barH >= 28 ? p.barY + 22 : plotBottom - 4;
      }
      parts.push(
        `<text x="${p.cx.toFixed(1)}" y="${commitLabelY.toFixed(1)}" text-anchor="middle" font-family="${FONT_MONO}" font-size="9" font-weight="600" fill="${palette.barLabel}">${p.commits}</text>`,
      );
    }

    // Token dot (all orange)
    const dotR = p.isToday ? 5.2 : 4.2;
    parts.push(
      `<circle cx="${p.cx.toFixed(1)}" cy="${p.tokY.toFixed(1)}" r="${dotR}" fill="${palette.lineStroke}" stroke="${palette.dotRing}" stroke-width="2"><title>${escapeXml(p.day)}: ${formatCompactNumber(p.tokens)} tokens</title></circle>`,
    );

    // Token value label
    if (p.tokens > 0) {
      const tokText = formatCompactNumber(p.tokens);
      const above = p.tokY > plotTop + 8;
      const ly = above ? p.tokY - 10 : p.tokY + 17;
      const pillW = tokText.length * 6.2 + 8;
      parts.push(
        `<rect x="${(p.cx - pillW / 2).toFixed(1)}" y="${(ly - 9.5).toFixed(1)}" width="${pillW.toFixed(1)}" height="13" rx="3" fill="${palette.labelPillBg}" />`,
      );
      parts.push(
        `<text x="${p.cx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-family="${FONT_MONO}" font-size="9.5" font-weight="600" fill="${palette.textPrimary}">${escapeXml(tokText)}</text>`,
      );
    }

    // X-axis weekday/TODAY + MM/DD
    const mmdd = `${Number(p.day.slice(5, 7))}/${Number(p.day.slice(8, 10))}`;
    parts.push(
      `<text x="${p.cx.toFixed(1)}" y="${(plotBottom + 15).toFixed(1)}" text-anchor="middle" font-family="${FONT_SANS}" font-size="10" font-weight="${p.isToday ? "700" : "500"}" fill="${p.isToday ? palette.textPrimary : palette.textSecondary}">${p.isToday ? "TODAY" : p.weekday}</text>`,
    );
    parts.push(
      `<text x="${p.cx.toFixed(1)}" y="${(plotBottom + 27).toFixed(1)}" text-anchor="middle" font-family="${FONT_MONO}" font-size="9" fill="${p.isToday ? palette.textSecondary : palette.textMuted}">${mmdd}</text>`,
    );
  }

  // Minimal bottom legend
  parts.push(
    `<rect x="${plotLeft}" y="${legY - 8}" width="9" height="9" rx="2" fill="${palette.barFillToday}" fill-opacity="0.65" />`,
  );
  parts.push(
    `<text x="${plotLeft + 13}" y="${legY}" font-family="${FONT_SANS}" font-size="9.5" fill="${palette.textMuted}">Daily commits</text>`,
  );
  parts.push(
    `<line x1="${plotLeft + 92}" y1="${legY - 3.5}" x2="${plotLeft + 106}" y2="${legY - 3.5}" stroke="${palette.lineStroke}" stroke-width="2" />`,
  );
  parts.push(
    `<circle cx="${plotLeft + 99}" cy="${legY - 3.5}" r="3" fill="${palette.lineStroke}" />`,
  );
  parts.push(
    `<text x="${plotLeft + 111}" y="${legY}" font-family="${FONT_SANS}" font-size="9.5" fill="${palette.textMuted}">Daily AI tokens${useLogScale ? " (log scale)" : ""}</text>`,
  );

  parts.push(`</svg>`);
  return parts.join("\n") + "\n";
}
