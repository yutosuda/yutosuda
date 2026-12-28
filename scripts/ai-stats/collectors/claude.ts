import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { UsageEvent } from "../types.ts";
import { formatDayInTimeZone } from "../utils.ts";

interface ClaudeRecord {
  day: string;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
}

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

export function collectClaudeCode(timeZone: string): UsageEvent[] {
  const root = path.join(os.homedir(), ".claude", "projects");
  if (!fs.existsSync(root)) return [];

  const files: string[] = [];
  collectJsonlFiles(root, files);

  const byMessageId = new Map<string, ClaudeRecord>();

  for (const file of files) {
    let content: string;
    try {
      content = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (!content.includes('"usage"')) continue;

    let start = 0;
    while (start < content.length) {
      let end = content.indexOf("\n", start);
      if (end === -1) end = content.length;
      const line = content.slice(start, end);
      start = end + 1;

      if (!line || !line.includes('"assistant"') || !line.includes('"usage"')) {
        continue;
      }

      let obj: any;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      if (obj?.type !== "assistant") continue;
      const msg = obj.message;
      if (!msg || typeof msg !== "object") continue;
      const usage = msg.usage;
      if (!usage || typeof usage !== "object") continue;

      const model = typeof msg.model === "string" && msg.model ? msg.model : "unknown";
      if (model === "<synthetic>") continue;

      const ts = obj.timestamp;
      if (typeof ts !== "string" || !ts) continue;
      const dt = new Date(ts);
      if (Number.isNaN(dt.getTime())) continue;

      const input = Number(usage.input_tokens) || 0;
      const output = Number(usage.output_tokens) || 0;
      const cacheRead = Number(usage.cache_read_input_tokens) || 0;
      const cacheWrite = Number(usage.cache_creation_input_tokens) || 0;
      const total = input + output + cacheRead + cacheWrite;
      if (total <= 0) continue;

      const id =
        (typeof msg.id === "string" && msg.id) ||
        (typeof obj.requestId === "string" && obj.requestId) ||
        (typeof obj.uuid === "string" && obj.uuid);
      if (!id) continue;

      const prev = byMessageId.get(id);
      if (!prev || total >= prev.total) {
        byMessageId.set(id, {
          day: formatDayInTimeZone(dt, timeZone),
          model,
          input,
          output,
          cacheRead,
          cacheWrite,
          total,
        });
      }
    }
  }

  // Collapse into day x model buckets so no per-message metadata escapes
  const buckets = new Map<string, UsageEvent>();
  for (const rec of byMessageId.values()) {
    const key = `${rec.day}\0${rec.model}`;
    let ev = buckets.get(key);
    if (!ev) {
      ev = {
        source: "claudeCode",
        day: rec.day,
        model: rec.model,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        turns: 0,
      };
      buckets.set(key, ev);
    }
    ev.inputTokens += rec.input;
    ev.outputTokens += rec.output;
    ev.cacheReadTokens += rec.cacheRead;
    ev.cacheWriteTokens += rec.cacheWrite;
    ev.turns += 1;
  }

  return Array.from(buckets.values());
}
