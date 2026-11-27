import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Usage } from "../usage.js";

const dir = join(homedir(), ".gemini", "antigravity-cli", "conversations");

/**
 * Antigravity stores each conversation as a SQLite file with protobuf blobs.
 * The format is undocumented; these field numbers were worked out from real data:
 *   gen_metadata.data (one row per model call)
 *     1.4   usage: 2 input, 3 output (= 9 thinking + 10 response), 4 cache write, 5 cache read
 *     1.19  model name
 *     1.20  key/value pairs, incl. "last_step_index"
 *   steps.metadata
 *     1.1   step time (unix seconds)
 */
export function readAntigravity(): Usage[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".db"))
    .flatMap((file) => {
      const db = new DatabaseSync(join(dir, file), { readOnly: true });
      try {
        const stepTime = new Map<string, number>();
        for (const r of db.prepare("SELECT idx, metadata FROM steps").all() as any[]) {
          stepTime.set(String(r.idx), num(sub(r.metadata, 1), 1));
        }
        return (db.prepare("SELECT data FROM gen_metadata").all() as any[]).map((r) => {
          const call = sub(r.data, 1);
          const usage = sub(call, 4);
          const info = Object.fromEntries(fields(call, 20).map((kv) => [str(kv as Uint8Array, 1), str(kv as Uint8Array, 2)]));
          return {
            tool: "Antigravity",
            model: str(call, 19),
            time: new Date((stepTime.get(info.last_step_index) ?? 0) * 1000),
            input: num(usage, 2),
            output: num(usage, 3),
            cacheRead: num(usage, 5),
            cacheWrite: num(usage, 4),
          };
        });
      } catch {
        return []; // unreadable or a newer, unknown format
      } finally {
        db.close();
      }
    });
}

/** Minimal protobuf reader: every value of field `n` (numbers, or bytes for nested messages and strings). */
function fields(buf: Uint8Array, n: number): (number | Uint8Array)[] {
  const out: (number | Uint8Array)[] = [];
  let i = 0;
  const varint = () => {
    let result = 0, scale = 1, byte;
    do {
      byte = buf[i++] ?? 0;
      result += (byte & 127) * scale;
      scale *= 128;
    } while (byte & 128);
    return result;
  };
  while (i < buf.length) {
    const key = varint(), field = Math.floor(key / 8), type = key % 8;
    let value: number | Uint8Array;
    if (type === 0) value = varint();
    else if (type === 2) {
      const length = varint();
      value = buf.subarray(i, i + length);
      i += length;
    } else if (type === 1 || type === 5) {
      i += type === 1 ? 8 : 4; // fixed-size numbers, not needed
      continue;
    } else break;
    if (field === n) out.push(value);
  }
  return out;
}

const sub = (buf: Uint8Array, n: number) => (fields(buf, n)[0] as Uint8Array | undefined) ?? new Uint8Array();
const num = (buf: Uint8Array, n: number) => (fields(buf, n)[0] as number | undefined) ?? 0;
const str = (buf: Uint8Array, n: number) => new TextDecoder().decode(sub(buf, n));
