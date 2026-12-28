import type { AggregatedStats, DaySummary } from "../types.ts";
import {
  blendHex,
  dayOfWeek,
  escapeXml,
  formatCompactNumber,
  formatCurrency,
  formatMonthYear,
  formatPercent,
  formatShortDate,
  monthShort,
} from "../utils.ts";

export type ThemeMode = "dark" | "light";

interface ThemePalette {
  canvasBg: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  emptyCell: string;
  emptyCellStroke: string;
  legendNeutral: [string, string, string, string, string];
  divider: string;
}

const THEMES: Record<ThemeMode, ThemePalette> = {
  dark: {
    canvasBg: "#0d1117",
    textPrimary: "#e6edf3",
    textSecondary: "#9198a1",
    textMuted: "#6e7681",
    emptyCell: "#161b22",
    emptyCellStroke: "#262c36",
    legendNeutral: ["#161b22", "#3a4350", "#586578", "#8b98aa", "#cdd6e2"],
    divider: "#21262d",
  },
  light: {
    canvasBg: "#ffffff",
    textPrimary: "#1f2328",
    textSecondary: "#57606a",
    textMuted: "#6e7781",
    emptyCell: "#ebedf0",
    emptyCellStroke: "#dce0e5",
    legendNeutral: ["#ebedf0", "#cfd6df", "#9ba7b8", "#657489", "#2f3a4a"],
    divider: "#d8dee4",
  },
};

const LEVEL_ALPHAS: Record<ThemeMode, [number, number, number, number]> = {
  dark: [0.30, 0.52, 0.76, 1.0],
  light: [0.28, 0.52, 0.76, 1.0],
};

const FONT_SANS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif";
const FONT_MONO =
  "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace";

function cellColor(
  day: DaySummary,
  stats: AggregatedStats,
  theme: ThemeMode,
  palette: ThemePalette,
): string {
  if (day.level === 0 || !day.topGroupId) return palette.emptyCell;
  const group = stats.groupMap[day.topGroupId];
  const baseColor = group
    ? theme === "dark"
      ? group.colorDark
      : group.colorLight
    : theme === "dark"
      ? "#94a3b8"
      : "#64748b";
  const alpha = LEVEL_ALPHAS[theme][day.level - 1];
  return blendHex(palette.canvasBg, baseColor, alpha);
}

export function renderHeatmapSvg(stats: AggregatedStats, theme: ThemeMode): string {
  const palette = THEMES[theme];
  const W = 724;
  const padX = 0;
  const innerW = W - padX * 2;

  const rangeLabel = `${formatMonthYear(stats.startDay)} – ${formatMonthYear(stats.endDay)}`;

  // Borderless KPI row (matching clean editorial layout)
  const kpiLabelY = 14;
  const kpiValY = 44;
  const kpiSubY = 61;

  const topGroup = stats.groups[0];
  const kpiItems: Array<{ label: string; value: string; sub: string; accent?: string }> = [
    {
      label: "TOKENS",
      value: formatCompactNumber(stats.totalTokens),
      sub: `${formatCompactNumber(stats.totalTurns)} turns`,
    },
  ];

  if (stats.showCost) {
    kpiItems.push({
      label: "COST",
      value: formatCurrency(stats.estimatedCostUsd),
      sub: "Est. API value",
    });
  }

  kpiItems.push(
    {
      label: "MODELS",
      value: `${stats.modelsUsed}`,
      sub: topGroup
        ? `${topGroup.label} (${formatPercent(topGroup.share)})`
        : "No models",
      accent: topGroup ? (theme === "dark" ? topGroup.colorDark : topGroup.colorLight) : undefined,
    },
    {
      label: "ACTIVE DAYS",
      value: `${stats.activeDays}`,
      sub:
        stats.firstDataDay && stats.lastDataDay
          ? `${formatShortDate(stats.firstDataDay)} – ${formatShortDate(stats.lastDataDay)}`
          : "No activity yet",
    },
  );

  const kpiColW = innerW / kpiItems.length;

  // Section caption above heatmap
  const captionY = 88;

  // Borderless heatmap geometry spanning full width
  const dayLabelW = 28;
  const monthLabelH = 16;
  const weeks = stats.weeksCount;

  const availGridW = innerW - dayLabelW;
  const gap = weeks <= 30 ? 4 : weeks <= 40 ? 3 : 2.5;
  const rawCell = (availGridW - gap * (weeks - 1)) / weeks;
  const cell = Math.min(22, Math.floor(rawCell * 10) / 10);
  const cellRx = cell >= 18 ? 4 : cell >= 12 ? 3 : 2;
  const gridW = weeks * cell + (weeks - 1) * gap;
  const gridH = 7 * cell + 6 * gap;

  const gridStartX = padX + dayLabelW + Math.max(0, (availGridW - gridW) / 2);
  const gridStartY = captionY + 12 + monthLabelH;
  const calFooterY = gridStartY + gridH + 16;

  // Share bar + 2-column legend
  const shareBarY = calFooterY + 14;
  const shareBarH = 6;
  const legendStartY = shareBarY + shareBarH + 20;
  const legendCols = 2;
  const legendColGap = 28;
  const legendColW = (innerW - legendColGap) / legendCols;
  const legendRowH = 22;
  const maxLegendItems = 12;
  const displayGroups =
    stats.groups.length <= maxLegendItems
      ? stats.groups
      : [
          ...stats.groups.slice(0, maxLegendItems - 1),
          (() => {
            const rest = stats.groups.slice(maxLegendItems - 1);
            const sumTokens = rest.reduce((a, g) => a + g.tokens.total, 0);
            const sumTurns = rest.reduce((a, g) => a + g.tokens.turns, 0);
            const sumTopDays = rest.reduce((a, g) => a + g.topDays, 0);
            return {
              id: "__other_overflow__",
              label: `other (+${rest.length})`,
              colorDark: "#94a3b8",
              colorLight: "#64748b",
              tokens: {
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                reasoning: 0,
                total: sumTokens,
                turns: sumTurns,
              },
              share: stats.totalTokens > 0 ? sumTokens / stats.totalTokens : 0,
              topDays: sumTopDays,
              activeDays: 0,
              estimatedCostUsd: rest.reduce((a, g) => a + g.estimatedCostUsd, 0),
            };
          })(),
        ];
  const legendRows = Math.ceil(displayGroups.length / legendCols);
  const totalH = Math.ceil(legendStartY + Math.max(1, legendRows) * legendRowH + 2);

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${totalH}" viewBox="0 0 ${W} ${totalH}" role="img" aria-label="AI Model Activity Heatmap">`,
  );
  parts.push(`<defs>
  <clipPath id="share-bar-clip">
    <rect x="${padX}" y="${shareBarY}" width="${innerW}" height="${shareBarH}" rx="3" />
  </clipPath>
</defs>`);

  // Borderless KPI strip
  kpiItems.forEach((item, i) => {
    const x = padX + i * kpiColW;
    parts.push(
      `<text x="${x.toFixed(1)}" y="${kpiLabelY}" font-family="${FONT_SANS}" font-size="10.5" font-weight="600" letter-spacing="0.08em" fill="${palette.textMuted}">${escapeXml(item.label)}</text>`,
    );
    parts.push(
      `<text x="${x.toFixed(1)}" y="${kpiValY}" font-family="${FONT_SANS}" font-size="26" font-weight="700" letter-spacing="-0.02em" fill="${palette.textPrimary}">${escapeXml(item.value)}</text>`,
    );
    const subX = item.accent ? x + 10 : x;
    if (item.accent) {
      parts.push(
        `<circle cx="${(x + 3.5).toFixed(1)}" cy="${kpiSubY - 3.5}" r="3" fill="${item.accent}" />`,
      );
    }
    parts.push(
      `<text x="${subX.toFixed(1)}" y="${kpiSubY}" font-family="${FONT_MONO}" font-size="10" fill="${palette.textSecondary}">${escapeXml(item.sub)}</text>`,
    );
  });

  // Caption line above calendar
  parts.push(
    `<text x="${padX}" y="${captionY}" font-family="${FONT_MONO}" font-size="9.5" letter-spacing="0.08em" fill="${palette.textMuted}">HUE = TOP MODEL · SHADE = DAILY TOKENS</text>`,
  );
  parts.push(
    `<text x="${W - padX}" y="${captionY}" text-anchor="end" font-family="${FONT_MONO}" font-size="9.5" fill="${palette.textMuted}">${escapeXml(rangeLabel)}</text>`,
  );

  // Weekday labels (Mon, Wed, Fri)
  const dayLabels: Array<[number, string]> = [
    [1, "Mon"],
    [3, "Wed"],
    [5, "Fri"],
  ];
  for (const [dow, label] of dayLabels) {
    const cy = gridStartY + dow * (cell + gap) + cell / 2 + 3.2;
    parts.push(
      `<text x="${(gridStartX - 7).toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="end" font-family="${FONT_SANS}" font-size="9.5" fill="${palette.textMuted}">${label}</text>`,
    );
  }

  // Month labels
  let lastMonth = "";
  let lastMonthX = -999;
  for (let w = 0; w < weeks; w++) {
    const idx = w * 7;
    if (idx >= stats.days.length) break;
    let labelDay = stats.days[idx].day;
    for (let d = 0; d < 7 && idx + d < stats.days.length; d++) {
      if (stats.days[idx + d].day.endsWith("-01")) {
        labelDay = stats.days[idx + d].day;
        break;
      }
    }
    const mKey = labelDay.slice(0, 7);
    if (mKey !== lastMonth) {
      const x = gridStartX + w * (cell + gap);
      if (x - lastMonthX >= 28) {
        parts.push(
          `<text x="${x.toFixed(1)}" y="${(gridStartY - 6).toFixed(1)}" font-family="${FONT_SANS}" font-size="10" font-weight="500" fill="${palette.textSecondary}">${monthShort(labelDay)}</text>`,
        );
        lastMonthX = x;
      }
      lastMonth = mKey;
    }
  }

  // Heatmap cells
  for (let i = 0; i < stats.days.length; i++) {
    const d = stats.days[i];
    const col = Math.floor(i / 7);
    const row = dayOfWeek(d.day);
    const x = gridStartX + col * (cell + gap);
    const y = gridStartY + row * (cell + gap);
    const fill = cellColor(d, stats, theme, palette);
    const stroke = d.level === 0 ? palette.emptyCellStroke : "none";

    const topLabel = d.topGroupId
      ? (stats.groupMap[d.topGroupId]?.label ?? d.topGroupId)
      : "No activity";
    const title =
      d.totalTokens > 0
        ? `${d.day}: ${topLabel} (${formatCompactNumber(d.totalTokens)} tokens, ${d.turns.toLocaleString("en-US")} turns)`
        : `${d.day}: No activity`;

    parts.push(
      `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${cell.toFixed(1)}" height="${cell.toFixed(1)}" rx="${cellRx}" fill="${fill}"${
        stroke !== "none" ? ` stroke="${stroke}" stroke-width="0.75"` : ""
      }><title>${escapeXml(title)}</title></rect>`,
    );
  }

  // Calendar footer: Updated date + Less/More intensity key
  parts.push(
    `<text x="${gridStartX.toFixed(1)}" y="${calFooterY.toFixed(1)}" font-family="${FONT_MONO}" font-size="9.5" fill="${palette.textMuted}">Updated ${escapeXml(stats.today)}</text>`,
  );

  const sq = 9;
  const sqGap = 3;
  const moreTextW = 28;
  const lessTextW = 26;
  const scaleBlockW = lessTextW + 5 * sq + 4 * sqGap + moreTextW + 4;
  const scaleStartX = gridStartX + gridW - scaleBlockW;
  parts.push(
    `<text x="${(scaleStartX + lessTextW - 4).toFixed(1)}" y="${calFooterY.toFixed(1)}" text-anchor="end" font-family="${FONT_SANS}" font-size="9.5" fill="${palette.textMuted}">Less</text>`,
  );
  palette.legendNeutral.forEach((c, idx) => {
    const sx = scaleStartX + lessTextW + idx * (sq + sqGap);
    parts.push(
      `<rect x="${sx.toFixed(1)}" y="${(calFooterY - 8).toFixed(1)}" width="${sq}" height="${sq}" rx="2" fill="${c}" />`,
    );
  });
  parts.push(
    `<text x="${(scaleStartX + lessTextW + 5 * sq + 4 * sqGap + 4).toFixed(1)}" y="${calFooterY.toFixed(1)}" font-family="${FONT_SANS}" font-size="9.5" fill="${palette.textMuted}">More</text>`,
  );

  // Stacked share bar
  parts.push(
    `<rect x="${padX}" y="${shareBarY}" width="${innerW}" height="${shareBarH}" rx="3" fill="${palette.emptyCell}" />`,
  );
  if (stats.totalTokens > 0 && displayGroups.length > 0) {
    const minSliver = 3;
    const rawWidths = displayGroups.map((g) =>
      Math.max(g.share * innerW, g.share > 0.0005 ? minSliver : 0),
    );
    const sumRaw = rawWidths.reduce((a, b) => a + b, 0);
    const scale = sumRaw > 0 ? innerW / sumRaw : 1;

    parts.push(`<g clip-path="url(#share-bar-clip)">`);
    let cursorX = padX;
    displayGroups.forEach((g, idx) => {
      const w = rawWidths[idx] * scale;
      if (w <= 0) return;
      const color = theme === "dark" ? g.colorDark : g.colorLight;
      const barTitle = `${g.label}: ${formatCompactNumber(g.tokens.total)} (${formatPercent(g.share)})`;
      parts.push(
        `<rect x="${cursorX.toFixed(2)}" y="${shareBarY}" width="${(w + 0.5).toFixed(2)}" height="${shareBarH}" fill="${color}"><title>${escapeXml(barTitle)}</title></rect>`,
      );
      cursorX += w;
    });
    parts.push(`</g>`);
  }

  // Model legend grid (2 columns)
  displayGroups.forEach((g, idx) => {
    const col = idx % legendCols;
    const row = Math.floor(idx / legendCols);
    const x = padX + col * (legendColW + legendColGap);
    const y = legendStartY + row * legendRowH;
    const color = theme === "dark" ? g.colorDark : g.colorLight;

    parts.push(
      `<rect x="${x.toFixed(1)}" y="${(y - 8).toFixed(1)}" width="9" height="9" rx="2.5" fill="${color}" />`,
    );
    parts.push(
      `<text x="${(x + 15).toFixed(1)}" y="${y.toFixed(1)}" font-family="${FONT_MONO}" font-size="10.5" font-weight="500" fill="${palette.textPrimary}">${escapeXml(g.label)}</text>`,
    );

    const rightX = x + legendColW;
    const shareStr = formatPercent(g.share);
    const tokStr = formatCompactNumber(g.tokens.total);
    const daysStr = g.topDays > 0 ? `${g.topDays}d` : "—";

    parts.push(
      `<text x="${(rightX - 88).toFixed(1)}" y="${y.toFixed(1)}" text-anchor="end" font-family="${FONT_MONO}" font-size="10.5" font-weight="600" fill="${palette.textSecondary}">${escapeXml(tokStr)}</text>`,
    );
    parts.push(
      `<text x="${(rightX - 34).toFixed(1)}" y="${y.toFixed(1)}" text-anchor="end" font-family="${FONT_MONO}" font-size="10.5" fill="${palette.textMuted}">${escapeXml(shareStr)}</text>`,
    );
    parts.push(
      `<text x="${rightX.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="end" font-family="${FONT_MONO}" font-size="10" fill="${palette.textMuted}">${escapeXml(daysStr)}</text>`,
    );
  });

  parts.push(`</svg>`);
  return parts.join("\n") + "\n";
}
