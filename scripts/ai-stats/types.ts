export interface ModelGroupConfig {
  id: string;
  label: string;
  patterns: string[];
  colorDark: string;
  colorLight: string;
}

export interface ModelRate {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface StatsConfig {
  githubUser: string;
  timeZone: string;
  showCost: boolean;
  calendar: {
    minWeeks: number;
    maxWeeks: number;
  };
  sources: {
    claudeCode: boolean;
    antigravity: boolean;
    opencode: boolean;
    codex: boolean;
  };
  modelGroups: ModelGroupConfig[];
  estimatedRatesPerMillionUsd?: Record<string, ModelRate>;
}

/**
 * Privacy-safe, aggregated event record.
 * Contains ONLY date/timestamp, source, model name, token counts, and turn count.
 * Never contains prompts, code, file paths, or repository names.
 */
export interface UsageEvent {
  source: "claudeCode" | "antigravity" | "opencode" | "codex";
  day: string; // YYYY-MM-DD in configured timeZone
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  turns: number;
}

export interface TokenBreakdown {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  total: number;
  turns: number;
}

export interface DaySummary {
  day: string; // YYYY-MM-DD
  totalTokens: number;
  turns: number;
  topGroupId: string | null;
  level: 0 | 1 | 2 | 3 | 4;
  byGroup: Record<string, TokenBreakdown>;
  commits: number;
}

export interface GroupSummary {
  id: string;
  label: string;
  colorDark: string;
  colorLight: string;
  tokens: TokenBreakdown;
  share: number; // 0..1
  topDays: number;
  activeDays: number;
  estimatedCostUsd: number;
}

export interface WeekMetrics {
  days: Array<{
    day: string;
    label: string;
    weekday: string;
    tokens: number;
    turns: number;
    commits: number;
    topGroupId: string | null;
  }>;
  tokens7d: number;
  tokensPrev7d: number;
  tokensDeltaPct: number | null;
  todayTokens: number;
  avg7dTokens: number;
  todayVsAvgRatio: number | null;
  commits7d: number;
  commitsPrev7d: number;
  commitsDeltaPct: number | null;
  todayCommits: number;
  avg7dCommits: number;
  todayCommitsVsAvgRatio: number | null;
}

export interface AggregatedStats {
  generatedAt: string;
  today: string;
  timeZone: string;
  showCost: boolean;
  startDay: string; // First day displayed in calendar (Sunday)
  endDay: string;   // Last day displayed in calendar (today or Saturday of current week)
  weeksCount: number;
  firstDataDay: string | null;
  lastDataDay: string | null;
  totalTokens: number;
  totalTurns: number;
  activeDays: number;
  modelsUsed: number;
  estimatedCostUsd: number;
  days: DaySummary[];
  groups: GroupSummary[];
  groupMap: Record<string, GroupSummary>;
  week: WeekMetrics;
  sourceCounts: Record<string, { turns: number; tokens: number }>;
}
