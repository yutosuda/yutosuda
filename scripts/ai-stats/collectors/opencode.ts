import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { UsageEvent } from "../types.ts";
import { formatDayInTimeZone } from "../utils.ts";

export function collectOpenCode(timeZone: string): UsageEvent[] {
  const dbPath = path.join(os.homedir(), ".local", "share", "opencode", "opencode.db");
  if (!fs.existsSync(dbPath)) return [];

  let db: DatabaseSync;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    return [];
  }

  const buckets = new Map<string, UsageEvent>();

  try {
    // Support both v2 (session_message) and legacy (message) table names
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>
    ).map((r) => r.name);

    const tableName = tables.includes("session_message")
      ? "session_message"
      : tables.includes("message")
        ? "message"
        : null;
    if (!tableName) return [];

    const rows = db
      .prepare(`SELECT time_created, data FROM ${tableName}`)
      .all() as Array<{ time_created: number; data: string }>;

    for (const row of rows) {
      let data: any;
      try {
        data = JSON.parse(row.data);
      } catch {
        continue;
      }
      const tok = data?.tokens;
      if (!tok || typeof tok !== "object") continue;

      const input = Number(tok.input) || 0;
      const output = Number(tok.output) || 0;
      const reasoning = Number(tok.reasoning) || 0;
      const cacheRead = Number(tok.cache?.read) || 0;
      const cacheWrite = Number(tok.cache?.write) || 0;
      const total = input + output + reasoning + cacheRead + cacheWrite;
      if (total <= 0) continue;

      const model =
        (typeof data.model?.id === "string" && data.model.id) ||
        (typeof data.modelID === "string" && data.modelID) ||
        "opencode-unknown";

      const tsMs =
        Number(data.time?.completed) ||
        Number(data.time?.created) ||
        Number(row.time_created) ||
        0;
      if (!tsMs) continue;

      const day = formatDayInTimeZone(new Date(tsMs), timeZone);
      const key = `${day}\0${model}`;
      let ev = buckets.get(key);
      if (!ev) {
        ev = {
          source: "opencode",
          day,
          model,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          reasoningTokens: 0,
          turns: 0,
        };
        buckets.set(key, ev);
      }
      ev.inputTokens += input;
      ev.outputTokens += output;
      ev.cacheReadTokens += cacheRead;
      ev.cacheWriteTokens += cacheWrite;
      ev.reasoningTokens += reasoning;
      ev.turns += 1;
    }
  } finally {
    try {
      db.close();
    } catch {
      // ignore
    }
  }

  return Array.from(buckets.values());
}
