import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { UsageEvent } from "../types.ts";
import { formatDayInTimeZone } from "../utils.ts";

interface PbField {
  fieldNumber: number;
  wireType: number;
  varint?: bigint;
  bytes?: Uint8Array;
}

const KNOWN_MODEL_ENUMS: Record<number, string> = {
  1532: "gemini-4-neon",
  1427: "gemini-4-carbon",
  1438: "gemini-4-carbon",
};

function decodeVarint(buf: Uint8Array, pos: number): [bigint, number] {
  let result = 0n;
  let shift = 0n;
  while (pos < buf.length) {
    const b = buf[pos++];
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return [result, pos];
    shift += 7n;
    if (shift > 70n) throw new Error("Varint overflow");
  }
  throw new Error("Truncated varint");
}

function parseProto(buf: Uint8Array): PbField[] {
  const fields: PbField[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const [tagBig, nextPos] = decodeVarint(buf, pos);
    pos = nextPos;
    const tag = Number(tagBig);
    const fieldNumber = tag >>> 3;
    const wireType = tag & 7;
    if (fieldNumber === 0) break;

    if (wireType === 0) {
      const [val, p2] = decodeVarint(buf, pos);
      pos = p2;
      fields.push({ fieldNumber, wireType, varint: val });
    } else if (wireType === 2) {
      const [lenBig, p2] = decodeVarint(buf, pos);
      const len = Number(lenBig);
      pos = p2;
      if (len < 0 || pos + len > buf.length) break;
      fields.push({ fieldNumber, wireType, bytes: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (wireType === 1) {
      if (pos + 8 > buf.length) break;
      pos += 8;
    } else if (wireType === 5) {
      if (pos + 4 > buf.length) break;
      pos += 4;
    } else {
      break;
    }
  }
  return fields;
}

function decodeUtf8(bytes?: Uint8Array): string {
  if (!bytes || bytes.length === 0) return "";
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8");
}

function parseTimestampMs(bytes?: Uint8Array): number | null {
  if (!bytes) return null;
  try {
    const fields = parseProto(bytes);
    let secs = 0;
    let nanos = 0;
    for (const f of fields) {
      if (f.fieldNumber === 1 && f.varint !== undefined) secs = Number(f.varint);
      if (f.fieldNumber === 2 && f.varint !== undefined) nanos = Number(f.varint);
    }
    if (secs > 1_500_000_000 && secs < 2_500_000_000) {
      return secs * 1000 + Math.floor(nanos / 1_000_000);
    }
  } catch {
    return null;
  }
  return null;
}

interface ParsedUsage {
  modelEnum: number;
  input: number;
  outputTotal: number;
  cacheRead: number;
  reasoning: number;
  visibleOutput: number;
  dedupKeys: string[];
}

function parseUsageMessage(bytes: Uint8Array): ParsedUsage | null {
  try {
    const fields = parseProto(bytes);
    let modelEnum = 0;
    let input = 0;
    let outputTotal = 0;
    let cacheRead = 0;
    let reasoning = 0;
    let visibleOutput = 0;
    const dedupKeys: string[] = [];

    for (const f of fields) {
      if (f.wireType === 0 && f.varint !== undefined) {
        const n = Number(f.varint);
        if (f.fieldNumber === 1) modelEnum = n;
        else if (f.fieldNumber === 2) input = n;
        else if (f.fieldNumber === 3) outputTotal = n;
        else if (f.fieldNumber === 5) cacheRead = n;
        else if (f.fieldNumber === 9) reasoning = n;
        else if (f.fieldNumber === 10) visibleOutput = n;
      } else if (f.wireType === 2 && f.bytes) {
        if (f.fieldNumber === 7 || f.fieldNumber === 11 || f.fieldNumber === 12) {
          const s = decodeUtf8(f.bytes);
          if (s) dedupKeys.push(`ag:${f.fieldNumber}:${s}`);
        }
      }
    }

    if (input + outputTotal + cacheRead <= 0) return null;
    return { modelEnum, input, outputTotal, cacheRead, reasoning, visibleOutput, dedupKeys };
  } catch {
    return null;
  }
}

function findAntigravityDbs(): string[] {
  const home = os.homedir();
  const candidates: string[] = [
    path.join(home, ".gemini", "antigravity", "conversations"),
    path.join(home, ".gemini", "antigravity-cli", "conversations"),
  ];

  // Also discover T3-managed Antigravity ACP conversation DBs dynamically
  const t3AgRoot = path.join(home, ".t3", "userdata", "providers", "antigravity");
  try {
    for (const entry of fs.readdirSync(t3AgRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      candidates.push(path.join(t3AgRoot, entry.name, "antigravity-acp", "conversations"));
    }
  } catch {
    // ignore missing directory
  }

  const dbs: string[] = [];
  for (const dir of candidates) {
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith(".db")) {
          dbs.push(path.join(dir, entry.name));
        }
      }
    } catch {
      // ignore missing directory
    }
  }
  return dbs;
}

export function collectAntigravity(timeZone: string): UsageEvent[] {
  const dbPaths = findAntigravityDbs();
  if (dbPaths.length === 0) return [];

  const seenDedupKeys = new Set<string>();
  const globalEnumToModel = new Map<number, string>(
    Object.entries(KNOWN_MODEL_ENUMS).map(([k, v]) => [Number(k), v]),
  );
  const buckets = new Map<string, UsageEvent>();

  for (const dbPath of dbPaths) {
    let db: DatabaseSync;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
    } catch {
      continue;
    }

    try {
      // 1. Build request-id -> modelName & enum -> modelName lookup from gen_metadata
      const reqToModel = new Map<string, string>();
      const localEnumToModel = new Map<number, string>();
      let genRows: Array<{ data: Uint8Array }> = [];
      try {
        genRows = db.prepare("SELECT data FROM gen_metadata WHERE data IS NOT NULL").all() as Array<{
          data: Uint8Array;
        }>;
      } catch {
        genRows = [];
      }

      for (const row of genRows) {
        if (!(row.data instanceof Uint8Array)) continue;
        try {
          const top = parseProto(row.data);
          for (const f of top) {
            if (f.fieldNumber !== 1 || !f.bytes) continue;
            const inner = parseProto(f.bytes);
            let enumId = 0;
            let modelName = "";
            let usageBytes: Uint8Array | undefined;
            for (const sf of inner) {
              if (sf.fieldNumber === 3 && sf.varint !== undefined) enumId = Number(sf.varint);
              else if (sf.fieldNumber === 19 && sf.bytes) modelName = decodeUtf8(sf.bytes);
              else if (sf.fieldNumber === 4 && sf.bytes) usageBytes = sf.bytes;
            }
            if (enumId && modelName) {
              localEnumToModel.set(enumId, modelName);
              if (!globalEnumToModel.has(enumId)) {
                globalEnumToModel.set(enumId, modelName);
              }
            }
            if (usageBytes && modelName) {
              const u = parseUsageMessage(usageBytes);
              if (u) {
                for (const k of u.dedupKeys) reqToModel.set(k, modelName);
              }
            }
          }
        } catch {
          // skip malformed row
        }
      }

      // 2. Extract timestamped usage records from steps.metadata
      let stepRows: Array<{ idx: number; metadata: Uint8Array }> = [];
      try {
        stepRows = db
          .prepare("SELECT idx, metadata FROM steps WHERE metadata IS NOT NULL ORDER BY idx")
          .all() as Array<{ idx: number; metadata: Uint8Array }>;
      } catch {
        stepRows = [];
      }

      for (const row of stepRows) {
        if (!(row.metadata instanceof Uint8Array)) continue;
        try {
          const fields = parseProto(row.metadata);
          let tsMs: number | null = null;
          let fallbackTsMs: number | null = null;
          let usageBytes: Uint8Array | undefined;
          let stepModelEnum = 0;

          for (const f of fields) {
            if (f.fieldNumber === 7 && f.bytes) {
              tsMs = parseTimestampMs(f.bytes) ?? tsMs;
            } else if (f.fieldNumber === 8 && f.bytes && tsMs === null) {
              tsMs = parseTimestampMs(f.bytes);
            } else if (f.fieldNumber === 1 && f.bytes && fallbackTsMs === null) {
              fallbackTsMs = parseTimestampMs(f.bytes);
            } else if (f.fieldNumber === 9 && f.bytes) {
              usageBytes = f.bytes;
            } else if (f.fieldNumber === 11 && f.varint !== undefined) {
              stepModelEnum = Number(f.varint);
            }
          }

          if (!usageBytes) continue;
          const usage = parseUsageMessage(usageBytes);
          if (!usage) continue;

          const effectiveTs = tsMs ?? fallbackTsMs;
          if (!effectiveTs) continue;

          if (usage.dedupKeys.length > 0) {
            if (usage.dedupKeys.some((k) => seenDedupKeys.has(k))) continue;
            for (const k of usage.dedupKeys) seenDedupKeys.add(k);
          }

          let model = "";
          for (const k of usage.dedupKeys) {
            const found = reqToModel.get(k);
            if (found) {
              model = found;
              break;
            }
          }
          const enumId = usage.modelEnum || stepModelEnum;
          if (!model && enumId) {
            model = localEnumToModel.get(enumId) ?? globalEnumToModel.get(enumId) ?? `antigravity-model-${enumId}`;
          }
          if (!model) model = "antigravity-unknown";

          const day = formatDayInTimeZone(new Date(effectiveTs), timeZone);
          // Avoid double-counting reasoning: outputTotal (f3) already equals visibleOutput (f10) + reasoning (f9)
          const visibleOut =
            usage.visibleOutput > 0
              ? usage.visibleOutput
              : Math.max(0, usage.outputTotal - usage.reasoning);

          const key = `${day}\0${model}`;
          let ev = buckets.get(key);
          if (!ev) {
            ev = {
              source: "antigravity",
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
          ev.inputTokens += usage.input;
          ev.outputTokens += visibleOut;
          ev.cacheReadTokens += usage.cacheRead;
          ev.reasoningTokens += usage.reasoning;
          ev.turns += 1;
        } catch {
          // skip malformed step
        }
      }
    } finally {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
  }

  return Array.from(buckets.values());
}
