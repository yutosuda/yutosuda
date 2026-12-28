import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { UsageEvent } from "../types.ts";
import { formatDayInTimeZone } from "../utils.ts";

function collectJsonlFiles(dir: string, out: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectJsonlFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      out.push(full);
    }
  }
}

export function collectCodex(timeZone: string): UsageEvent[] {
  const home = os.homedir();
  const dirs = [
    path.join(home, ".codex", "sessions"),
    path.join(home, ".codex", "archived_sessions"),
  ];

  const files: string[] = [];
  for (const d of dirs) collectJsonlFiles(d, files);
  if (files.length === 0) return [];

  const buckets = new Map<string, UsageEvent>();

  for (const file of files) {
    let content: string;
    try {
      content = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }

    let currentModel = "codex-unknown";
    let prevTotalSig = "";

    for (const line of content.split("\n")) {
      if (!line) continue;
      let obj: any;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }

      const payload = obj?.payload;
      if (!payload || typeof payload !== "object") continue;

      if (obj.type === "turn_context" && typeof payload.model === "string" && payload.model) {
        currentModel = payload.model;
        continue;
      }

      if (obj.type === "event_msg" && payload.type === "token_count" && payload.info) {
        const info = payload.info;
        const totUsage = info.total_token_usage;
        const sig = totUsage ? JSON.stringify(totUsage) : "";
        if (sig && sig === prevTotalSig) continue;
        prevTotalSig = sig;

        const u = info.last_token_usage;
        if (!u || typeof u !== "object") continue;

        const ts = obj.timestamp;
        if (typeof ts !== "string" || !ts) continue;
        const dt = new Date(ts);
        if (Number.isNaN(dt.getTime())) continue;

        const rawInput = Number(u.input_tokens) || 0;
        const cacheRead = Number(u.cached_input_tokens) || 0;
        const cacheWrite = Number(u.cache_write_input_tokens) || 0;
        const rawOutput = Number(u.output_tokens) || 0;
        const reasoning = Number(u.reasoning_output_tokens) || 0;

        // OpenAI input_tokens includes cached_input_tokens; output_tokens includes reasoning_output_tokens
        const uncachedInput = Math.max(0, rawInput - cacheRead);
        const visibleOutput = Math.max(0, rawOutput - reasoning);
        const total = uncachedInput + cacheRead + cacheWrite + visibleOutput + reasoning;
        if (total <= 0) continue;

        const day = formatDayInTimeZone(dt, timeZone);
        const key = `${day}\0${currentModel}`;
        let ev = buckets.get(key);
        if (!ev) {
          ev = {
            source: "codex",
            day,
            model: currentModel,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            reasoningTokens: 0,
            turns: 0,
          };
          buckets.set(key, ev);
        }
        ev.inputTokens += uncachedInput;
        ev.outputTokens += visibleOutput;
        ev.cacheReadTokens += cacheRead;
        ev.cacheWriteTokens += cacheWrite;
        ev.reasoningTokens += reasoning;
        ev.turns += 1;
      }
    }
  }

  return Array.from(buckets.values());
}
