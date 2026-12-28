import type {
  AggregatedStats,
  DaySummary,
  GroupSummary,
  ModelGroupConfig,
  StatsConfig,
  TokenBreakdown,
  UsageEvent,
  WeekMetrics,
} from "./types.ts";
import {
  addDays,
  dayOfWeek,
  diffDays,
  formatDayInTimeZone,
  formatShortDate,
  weekdayShort,
} from "./utils.ts";

function emptyBreakdown(): TokenBreakdown {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    total: 0,
    turns: 0,
  };
}

function addEventToBreakdown(b: TokenBreakdown, ev: UsageEvent): void {
  b.input += ev.inputTokens;
  b.output += ev.outputTokens;
  b.cacheRead += ev.cacheReadTokens;
  b.cacheWrite += ev.cacheWriteTokens;
  b.reasoning += ev.reasoningTokens;
  b.total +=
    ev.inputTokens +
    ev.outputTokens +
    ev.cacheReadTokens +
    ev.cacheWriteTokens +
    ev.reasoningTokens;
  b.turns += ev.turns;
}

class ModelClassifier {
  private readonly rules: Array<{ group: ModelGroupConfig; regexes: RegExp[] }>;
  private readonly fallback: ModelGroupConfig;

  constructor(groups: ModelGroupConfig[]) {
    this.rules = groups.map((g) => ({
      group: g,
      regexes: g.patterns.map((p) => new RegExp(p, "i")),
    }));
    this.fallback =
      groups.find((g) => g.id === "other") ??
      groups[groups.length - 1] ?? {
        id: "other",
        label: "Other",
        patterns: [".*"],
        colorDark: "#94a3b8",
        colorLight: "#64748b",
      };
  }

  classify(model: string): ModelGroupConfig {
    for (const rule of this.rules) {
      if (rule.regexes.some((re) => re.test(model))) {
        return rule.group;
      }
    }
    return this.fallback;
  }
}

function computeIntensityLevels(days: DaySummary[]): void {
  const activeTotals = days
    .filter((d) => d.totalTokens > 0)
    .map((d) => Math.log10(d.totalTokens + 1))
    .sort((a, b) => a - b);

  if (activeTotals.length === 0) return;

  let q1: number;
  let q2: number;
  let q3: number;

  if (activeTotals.length >= 4) {
    const quantile = (p: number) => {
      const idx = (activeTotals.length - 1) * p;
      const lo = Math.floor(idx);
      const hi = Math.ceil(idx);
      const t = idx - lo;
      return activeTotals[lo] * (1 - t) + activeTotals[hi] * t;
    };
    q1 = quantile(0.25);
    q2 = quantile(0.5);
    q3 = quantile(0.75);
  } else {
    const min = activeTotals[0];
    const max = activeTotals[activeTotals.length - 1];
    const span = Math.max(0.001, max - min);
    q1 = min + span * 0.25;
    q2 = min + span * 0.5;
    q3 = min + span * 0.75;
  }

  for (const d of days) {
    if (d.totalTokens <= 0) {
      d.level = 0;
      continue;
    }
    const lv = Math.log10(d.totalTokens + 1);
    if (lv <= q1) d.level = 1;
    else if (lv <= q2) d.level = 2;
    else if (lv <= q3) d.level = 3;
    else d.level = 4;
  }
}

function estimateCostUsd(
  groupId: string,
  b: TokenBreakdown,
  rates?: StatsConfig["estimatedRatesPerMillionUsd"],
): number {
  if (!rates) return 0;
  const r = rates[groupId] ?? rates["other"];
  if (!r) return 0;
  return (
    (b.input * r.input +
      (b.output + b.reasoning) * r.output +
      b.cacheRead * r.cacheRead +
      b.cacheWrite * r.cacheWrite) /
    1_000_000
  );
}

export function aggregateStats(
  events: UsageEvent[],
  commitsByDay: Record<string, number>,
  config: StatsConfig,
  now: Date = new Date(),
): AggregatedStats {
  const today = formatDayInTimeZone(now, config.timeZone);
  const classifier = new ModelClassifier(config.modelGroups);

  // Source counts across all events
  const sourceCounts: Record<string, { turns: number; tokens: number }> = {};
  for (const ev of events) {
    const tok =
      ev.inputTokens +
      ev.outputTokens +
      ev.cacheReadTokens +
      ev.cacheWriteTokens +
      ev.reasoningTokens;
    const sc = (sourceCounts[ev.source] ??= { turns: 0, tokens: 0 });
    sc.turns += ev.turns;
    sc.tokens += tok;
  }

  // Group all events by day & modelGroup first
  const rawDayMap = new Map<string, Record<string, TokenBreakdown>>();
  let earliestEventDay: string | null = null;
  let latestEventDay: string | null = null;

  for (const ev of events) {
    if (ev.day > today) continue; // ignore clock-skew future events
    const group = classifier.classify(ev.model);
    let dayGroups = rawDayMap.get(ev.day);
    if (!dayGroups) {
      dayGroups = {};
      rawDayMap.set(ev.day, dayGroups);
    }
    let breakdown = dayGroups[group.id];
    if (!breakdown) {
      breakdown = emptyBreakdown();
      dayGroups[group.id] = breakdown;
    }
    addEventToBreakdown(breakdown, ev);

    if (!earliestEventDay || ev.day < earliestEventDay) earliestEventDay = ev.day;
    if (!latestEventDay || ev.day > latestEventDay) latestEventDay = ev.day;
  }

  // Determine calendar window: [minWeeks .. maxWeeks], expanding from data start month
  const minWeeks = Math.max(12, config.calendar.minWeeks || 26);
  const maxWeeks = Math.max(minWeeks, config.calendar.maxWeeks || 52);
  const thisWeekSunday = addDays(today, -dayOfWeek(today));
  const minStartSunday = addDays(thisWeekSunday, -(minWeeks - 1) * 7);
  const maxStartSunday = addDays(thisWeekSunday, -(maxWeeks - 1) * 7);

  let startDay = minStartSunday;
  if (earliestEventDay) {
    const monthFirst = `${earliestEventDay.slice(0, 7)}-01`;
    const dataMonthSunday = addDays(monthFirst, -dayOfWeek(monthFirst));
    if (dataMonthSunday < minStartSunday) {
      startDay = dataMonthSunday < maxStartSunday ? maxStartSunday : dataMonthSunday;
    }
  }

  const totalCalendarDays = diffDays(startDay, today) + 1;
  const weeksCount = Math.ceil(totalCalendarDays / 7);

  // Build DaySummary array for calendar window
  const days: DaySummary[] = [];
  const groupTotals = new Map<
    string,
    { tokens: TokenBreakdown; topDays: number; activeDays: number }
  >();

  let totalTokens = 0;
  let totalTurns = 0;
  let activeDays = 0;
  let firstDataDay: string | null = null;
  let lastDataDay: string | null = null;

  for (let i = 0; i < totalCalendarDays; i++) {
    const day = addDays(startDay, i);
    const byGroup = rawDayMap.get(day) ?? {};
    let dayTokens = 0;
    let dayTurns = 0;
    let topGroupId: string | null = null;
    let topGroupTokens = 0;

    for (const [gid, b] of Object.entries(byGroup)) {
      dayTokens += b.total;
      dayTurns += b.turns;
      if (b.total > topGroupTokens) {
        topGroupTokens = b.total;
        topGroupId = gid;
      }

      let gt = groupTotals.get(gid);
      if (!gt) {
        gt = { tokens: emptyBreakdown(), topDays: 0, activeDays: 0 };
        groupTotals.set(gid, gt);
      }
      gt.tokens.input += b.input;
      gt.tokens.output += b.output;
      gt.tokens.cacheRead += b.cacheRead;
      gt.tokens.cacheWrite += b.cacheWrite;
      gt.tokens.reasoning += b.reasoning;
      gt.tokens.total += b.total;
      gt.tokens.turns += b.turns;
      if (b.total > 0) gt.activeDays += 1;
    }

    if (topGroupId) {
      const gt = groupTotals.get(topGroupId);
      if (gt) gt.topDays += 1;
    }

    if (dayTokens > 0) {
      activeDays += 1;
      if (!firstDataDay) firstDataDay = day;
      lastDataDay = day;
    }
    totalTokens += dayTokens;
    totalTurns += dayTurns;

    days.push({
      day,
      totalTokens: dayTokens,
      turns: dayTurns,
      topGroupId,
      level: 0,
      byGroup,
      commits: commitsByDay[day] ?? 0,
    });
  }

  computeIntensityLevels(days);

  // Build sorted GroupSummary list (only groups with >0 tokens in window)
  const configById = new Map(config.modelGroups.map((g) => [g.id, g]));
  const groups: GroupSummary[] = [];
  let estimatedCostUsd = 0;

  for (const [gid, gt] of groupTotals.entries()) {
    if (gt.tokens.total <= 0) continue;
    const cfg = configById.get(gid) ?? {
      id: gid,
      label: gid,
      patterns: [],
      colorDark: "#94a3b8",
      colorLight: "#64748b",
    };
    const cost = estimateCostUsd(gid, gt.tokens, config.estimatedRatesPerMillionUsd);
    estimatedCostUsd += cost;
    groups.push({
      id: cfg.id,
      label: cfg.label,
      colorDark: cfg.colorDark,
      colorLight: cfg.colorLight,
      tokens: gt.tokens,
      share: totalTokens > 0 ? gt.tokens.total / totalTokens : 0,
      topDays: gt.topDays,
      activeDays: gt.activeDays,
      estimatedCostUsd: cost,
    });
  }

  groups.sort((a, b) => b.tokens.total - a.tokens.total);

  const groupMap: Record<string, GroupSummary> = {};
  for (const g of groups) groupMap[g.id] = g;

  // Compute Last 7 Days vs Previous 7 Days metrics
  const dayLookup = new Map(days.map((d) => [d.day, d]));
  const getDayTokens = (day: string): number => {
    const found = dayLookup.get(day);
    if (found) return found.totalTokens;
    const raw = rawDayMap.get(day);
    if (!raw) return 0;
    return Object.values(raw).reduce((acc, b) => acc + b.total, 0);
  };
  const getDayTurns = (day: string): number => {
    const found = dayLookup.get(day);
    if (found) return found.turns;
    const raw = rawDayMap.get(day);
    if (!raw) return 0;
    return Object.values(raw).reduce((acc, b) => acc + b.turns, 0);
  };

  const weekDays: WeekMetrics["days"] = [];
  let tokens7d = 0;
  let commits7d = 0;
  for (let offset = -6; offset <= 0; offset++) {
    const day = addDays(today, offset);
    const tokens = getDayTokens(day);
    const turns = getDayTurns(day);
    const commits = commitsByDay[day] ?? 0;
    const topGroupId = dayLookup.get(day)?.topGroupId ?? null;
    tokens7d += tokens;
    commits7d += commits;
    weekDays.push({
      day,
      label: formatShortDate(day),
      weekday: weekdayShort(day),
      tokens,
      turns,
      commits,
      topGroupId,
    });
  }

  let tokensPrev7d = 0;
  let commitsPrev7d = 0;
  for (let offset = -13; offset <= -7; offset++) {
    const day = addDays(today, offset);
    tokensPrev7d += getDayTokens(day);
    commitsPrev7d += commitsByDay[day] ?? 0;
  }

  const todayEntry = weekDays[weekDays.length - 1];
  const avg7dTokens = tokens7d / 7;
  const avg7dCommits = commits7d / 7;

  const week: WeekMetrics = {
    days: weekDays,
    tokens7d,
    tokensPrev7d,
    tokensDeltaPct:
      tokensPrev7d > 0 ? ((tokens7d - tokensPrev7d) / tokensPrev7d) * 100 : null,
    todayTokens: todayEntry?.tokens ?? 0,
    avg7dTokens,
    todayVsAvgRatio: avg7dTokens > 0 ? (todayEntry?.tokens ?? 0) / avg7dTokens : null,
    commits7d,
    commitsPrev7d,
    commitsDeltaPct:
      commitsPrev7d > 0 ? ((commits7d - commitsPrev7d) / commitsPrev7d) * 100 : null,
    todayCommits: todayEntry?.commits ?? 0,
    avg7dCommits,
    todayCommitsVsAvgRatio:
      avg7dCommits > 0 ? (todayEntry?.commits ?? 0) / avg7dCommits : null,
  };

  const showCostEnv = process.env.SHOW_COST;
  const showCost =
    showCostEnv !== undefined
      ? showCostEnv === "1" || showCostEnv.toLowerCase() === "true"
      : Boolean(config.showCost);

  return {
    generatedAt: now.toISOString(),
    today,
    timeZone: config.timeZone,
    showCost,
    startDay,
    endDay: today,
    weeksCount,
    firstDataDay,
    lastDataDay,
    totalTokens,
    totalTurns,
    activeDays,
    modelsUsed: groups.length,
    estimatedCostUsd,
    days,
    groups,
    groupMap,
    week,
    sourceCounts,
  };
}
