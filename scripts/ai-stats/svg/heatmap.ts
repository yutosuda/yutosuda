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
  bg: string;
  border: string;
  panelBg: string;
  panelBorder: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  emptyCell: string;
  emptyCellStroke: string;
  cellStrokeOpacity: number;
  legendNeutral: [string, string, string, string, string];
  divider: string;
}

const THEMES: Record<ThemeMode, ThemePalette> = {
  dark: {
    bg: "#0d1117",
    border: "#30363d",
    panelBg: "#161b22",
    panelBorder: "#262c36",
    textPrimary: "#e6edf3",
    textSecondary: "#9198a1",
    textMuted: "#6e7681",
    emptyCell: "#1c2128",
    emptyCellStroke: "#2b313a",
    cellStrokeOpacity: 0.14,
    legendNeutral: ["#1c2128", "#3a4350", "#586578", "#8b98aa", "#cdd6e2"],
    divider: "#21262d",
  },
  light: {
    bg: "#ffffff",
    border: "#d0d7de",
    panelBg: "#f6f8fa",
    panelBorder: "#e1e7ed",
    textPrimary: "#1f2328",
    textSecondary: "#57606a",
    textMuted: "#6e7781",
    emptyCell: "#ebedf0",
    emptyCellStroke: "#dce0e5",
    cellStrokeOpacity: 0.12,
    legendNeutral: ["#ebedf0", "#cfd6df", "#9ba7b8", "#657489", "#2f3a4a"],
    divider: "#e6ebf1",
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
  const blendBase = theme === "dark" ? "#161b22" : "#ffffff";
  return blendHex(blendBase, baseColor, alpha);
}

export function renderHeatmapSvg(stats: AggregatedStats, theme: ThemeMode): string {
  const palette = THEMES[theme];
  const W = 724;
  const padX = 20;
  const innerW = W - padX * 2; // 684

  // Header
  const headerY = 20;
  const rangeLabel = `${formatMonthYear(stats.startDay)} – ${formatMonthYear(stats.endDay)}`;

  // KPI strip
  const kpiY = 50;
  const kpiH = 62;
  const kpiGap = 10;

  const topGroup = stats.groups[0];
  const kpiItems: Array<{ label: string; value: string; sub: string; accent?: string }> = [
    {
      label: "TOTAL TOKENS",
      value: formatCompactNumber(stats.totalTokens),
      sub: `${formatCompactNumber(stats.totalTurns)} turns`,
    },
    {
      label: "ACTIVE DAYS",
      value: `${stats.activeDays} days`,
      sub:
        stats.firstDataDay && stats.lastDataDay
          ? `${formatShortDate(stats.firstDataDay)} – ${formatShortDate(stats.lastDataDay)}`
          : "No activity yet",
    },
    {
      label: "MODELS USED",
      value: `${stats.modelsUsed}`,
      sub: topGroup
        ? stats.showCost
          ? `${topGroup.label} (${formatPercent(topGroup.share)})`
          : `Top: ${topGroup.label} (${formatPercent(topGroup.share)})`
        : "No models",
      accent: topGroup ? (theme === "dark" ? topGroup.colorDark : topGroup.colorLight) : undefined,
    },
  ];

  if (stats.showCost) {
    kpiItems.push({
      label: "EST. API VALUE",
      value: formatCurrency(stats.estimatedCostUsd),
      sub: "List-price estimate",
    });
  }

  const kpiCardW = (innerW - kpiGap * (kpiItems.length - 1)) / kpiItems.length;

  // Heatmap panel geometry
  const calPanelY = kpiY + kpiH + 14;
  const calPadX = 14;
  const calPadTop = 14;
  const dayLabelW = 28;
  const monthLabelH = 16;
  const weeks = stats.weeksCount;

  const availGridW = innerW - calPadX * 2 - dayLabelW; // 628
  const gap = weeks <= 30 ? 4 : weeks <= 40 ? 3 : 2.5;
  const rawCell = (availGridW - gap * (weeks - 1)) / weeks;
  const cell = Math.min(20, Math.floor(rawCell * 10) / 10);
  const cellRx = cell >= 16 ? 4 : cell >= 12 ? 3 : 2;
  const gridW = weeks * cell + (weeks - 1) * gap;
  const gridH = 7 * cell + 6 * gap;

  // Center the grid horizontally inside the remaining space
  const gridStartX = padX + calPadX + dayLabelW + Math.max(0, (availGridW - gridW) / 2);
  const gridStartY = calPanelY + calPadTop + monthLabelH;
  const calFooterY = gridStartY + gridH + 16;
  const calPanelH = calFooterY + 12 - calPanelY;

  // Legend section
  const shareBarY = calPanelY + calPanelH + 16;
  const shareBarH = 8;
  const legendStartY = shareBarY + shareBarH + 18;
  const legendCols = 2;
  const legendColGap = 20;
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
              label: `Other (+${rest.length})`,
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
  const totalH = Math.ceil(legendStartY + Math.max(1, legendRows) * legendRowH + 16);

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${totalH}" viewBox="0 0 ${W} ${totalH}" role="img" aria-label="AI Model Activity Heatmap">`,
  );
  parts.push(`<defs>
  <clipPath id="share-bar-clip">
    <rect x="${padX}" y="${shareBarY}" width="${innerW}" height="${shareBarH}" rx="4" />
  </clipPath>
</defs>`);

  // Outer card background
  parts.push(
    `<rect x="0.5" y="0.5" width="${W - 1}" height="${totalH - 1}" rx="12" fill="${palette.bg}" stroke="${palette.border}" />`,
  );

  // Header
  const headerDotColors = stats.groups
    .slice(0, 3)
    .map((g) => (theme === "dark" ? g.colorDark : g.colorLight));
  let titleX = padX;
  if (headerDotColors.length > 0) {
    headerDotColors.forEach((c, idx) => {
      parts.push(`<circle cx="${padX + 4 + idx * 9}" cy="${headerY + 10}" r="3.5" fill="${c}" />`);
    });
    titleX = padX + headerDotColors.length * 9 + 6;
  }

  parts.push(
    `<text x="${titleX}" y="${headerY + 14}" font-family="${FONT_SANS}" font-size="12.5" font-weight="700" letter-spacing="0.06em" fill="${palette.textPrimary}">AI MODEL ACTIVITY</text>`,
  );
  parts.push(
    `<text x="${W - padX}" y="${headerY + 14}" text-anchor="end" font-family="${FONT_MONO}" font-size="10.5" fill="${palette.textMuted}">${escapeXml(rangeLabel)} · Updated ${escapeXml(stats.today)}</text>`,
  );

  // KPI cards
  kpiItems.forEach((item, i) => {
    const x = padX + i * (kpiCardW + kpiGap);
    parts.push(
      `<rect x="${x.toFixed(1)}" y="${kpiY}" width="${kpiCardW.toFixed(1)}" height="${kpiH}" rx="8" fill="${palette.panelBg}" stroke="${palette.panelBorder}" />`,
    );
    parts.push(
      `<text x="${(x + 12).toFixed(1)}" y="${kpiY + 17}" font-family="${FONT_SANS}" font-size="9.5" font-weight="600" letter-spacing="0.06em" fill="${palette.textMuted}">${escapeXml(item.label)}</text>`,
    );
    parts.push(
      `<text x="${(x + 12).toFixed(1)}" y="${kpiY + 40}" font-family="${FONT_MONO}" font-size="19" font-weight="700" fill="${palette.textPrimary}">${escapeXml(item.value)}</text>`,
    );
    const subX = item.accent ? x + 22 : x + 12;
    if (item.accent) {
      parts.push(
        `<circle cx="${(x + 15).toFixed(1)}" cy="${kpiY + 51.5}" r="3" fill="${item.accent}" />`,
      );
    }
    parts.push(
      `<text x="${subX.toFixed(1)}" y="${kpiY + 55}" font-family="${FONT_SANS}" font-size="10" fill="${palette.textSecondary}">${escapeXml(item.sub)}</text>`,
    );
  });

  // Calendar inner panel
  parts.push(
    `<rect x="${padX}" y="${calPanelY}" width="${innerW}" height="${calPanelH.toFixed(1)}" rx="8" fill="${palette.panelBg}" stroke="${palette.panelBorder}" />`,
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
      `<text x="${(gridStartX - 6).toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="end" font-family="${FONT_SANS}" font-size="9.5" fill="${palette.textMuted}">${label}</text>`,
    );
  }

  // Month labels
  let lastMonth = "";
  let lastMonthX = -999;
  for (let w = 0; w < weeks; w++) {
    const idx = w * 7;
    if (idx >= stats.days.length) break;
    // Prefer the month of the first day of the week, or the 1st of month if it falls in this week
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

    const topLabel = d.topGroupId ? (stats.groupMap[d.topGroupId]?.label ?? d.topGroupId) : "No activity";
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

  // Calendar footer: explanation + Less/More intensity key
  parts.push(
    `<text x="${padX + calPadX}" y="${calFooterY.toFixed(1)}" font-family="${FONT_SANS}" font-size="9.5" fill="${palette.textMuted}">Hue = top model of the day · Shade = daily token volume (log quartiles)</text>`,
  );

  const sq = 9;
  const sqGap = 3;
  const moreTextW = 28;
  const lessTextW = 26;
  const scaleBlockW = lessTextW + 5 * sq + 4 * sqGap + moreTextW + 8;
  const scaleStartX = padX + innerW - calPadX - scaleBlockW;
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
    `<rect x="${padX}" y="${shareBarY}" width="${innerW}" height="${shareBarH}" rx="4" fill="${palette.emptyCell}" />`,
  );
  if (stats.totalTokens > 0 && displayGroups.length > 0) {
    // Allocate bar widths with minimum visual sliver for small non-zero models
    const minSliver = 3;
    const rawWidths = displayGroups.map((g) => Math.max(g.share * innerW, g.share > 0.0005 ? minSliver : 0));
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

    parts.push(`<circle cx="${(x + 5).toFixed(1)}" cy="${(y - 3.5).toFixed(1)}" r="4" fill="${color}" />`);
    parts.push(
      `<text x="${(x + 15).toFixed(1)}" y="${y.toFixed(1)}" font-family="${FONT_SANS}" font-size="11" font-weight="500" fill="${palette.textPrimary}">${escapeXml(g.label)}</text>`,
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
