const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getDayFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function formatDayInTimeZone(date: Date, timeZone: string): string {
  return getDayFormatter(timeZone).format(date);
}

export function parseDayUtc(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatDayUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(day: string, delta: number): string {
  const dt = parseDayUtc(day);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return formatDayUtc(dt);
}

export function diffDays(startDay: string, endDay: string): number {
  const ms = parseDayUtc(endDay).getTime() - parseDayUtc(startDay).getTime();
  return Math.round(ms / 86_400_000);
}

/** 0 = Sunday .. 6 = Saturday */
export function dayOfWeek(day: string): number {
  return parseDayUtc(day).getUTCDay();
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function monthShort(day: string): string {
  const m = Number(day.slice(5, 7)) - 1;
  return MONTH_SHORT[m] ?? "";
}

export function weekdayShort(day: string): string {
  return WEEKDAY_SHORT[dayOfWeek(day)] ?? "";
}

export function formatShortDate(day: string): string {
  const m = Number(day.slice(5, 7));
  const d = Number(day.slice(8, 10));
  return `${MONTH_SHORT[m - 1]} ${d}`;
}

export function formatMonthYear(day: string): string {
  const y = day.slice(0, 4);
  const m = Number(day.slice(5, 7)) - 1;
  return `${MONTH_SHORT[m]} ${y}`;
}

export function formatCompactNumber(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "0";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1e12) return `${sign}${(abs / 1e12).toFixed(abs >= 1e13 ? 1 : 2)}T`;
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(abs >= 1e10 ? 1 : 2)}B`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(abs >= 1e7 ? 1 : 1)}M`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(abs >= 1e4 ? 1 : 1)}K`;
  return `${sign}${Math.round(abs).toLocaleString("en-US")}`;
}

export function formatCompactTokensAxis(n: number): string {
  if (n <= 0) return "0";
  if (n >= 1e9) return `${trimTrailingZero((n / 1e9).toFixed(1))}B`;
  if (n >= 1e6) return `${trimTrailingZero((n / 1e6).toFixed(1))}M`;
  if (n >= 1e3) return `${trimTrailingZero((n / 1e3).toFixed(0))}K`;
  return `${Math.round(n)}`;
}

function trimTrailingZero(s: string): string {
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}

export function formatPercent(ratio: number): string {
  const pct = ratio * 100;
  if (pct === 0) return "0%";
  if (pct < 0.1) return "<0.1%";
  if (pct < 10) return `${pct.toFixed(1)}%`;
  return `${pct.toFixed(1)}%`;
}

export function formatCurrency(usd: number): string {
  if (usd >= 1000) return `$${Math.round(usd).toLocaleString("en-US")}`;
  if (usd >= 10) return `$${usd.toFixed(0)}`;
  return `$${usd.toFixed(2)}`;
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  );
}

/**
 * Blend `fgHex` over `bgHex` at weight `alpha` (0 = bgHex, 1 = fgHex).
 */
export function blendHex(bgHex: string, fgHex: string, alpha: number): string {
  const [br, bg, bb] = hexToRgb(bgHex);
  const [fr, fg, fb] = hexToRgb(fgHex);
  return rgbToHex(
    br + (fr - br) * alpha,
    bg + (fg - bg) * alpha,
    bb + (fb - bb) * alpha,
  );
}
