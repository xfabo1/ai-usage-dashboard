import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** One model call (or a group of calls, see `calls`), in the same shape for every tool. */
export interface Usage {
  tool: string;
  model: string;
  time: Date;
  input: number; // input tokens not served from cache
  output: number;
  cacheRead: number;
  cacheWrite: number;
  calls?: number; // for logs that only keep totals over several calls; otherwise 1
}

/** Usage totals and number of model calls for one day, tool and model. */
export type Row = Omit<Usage, "time"> & { day: string; calls: number };

/** Every .jsonl file under `dir` (recursive), each as a list of parsed lines. */
export function readJsonl(dir: string): any[][] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".jsonl"))
    .map((file) =>
      readFileSync(join(dir, file), "utf8")
        .split("\n")
        .flatMap((line) => {
          try {
            return [JSON.parse(line)];
          } catch {
            return []; // empty or half-written line
          }
        }),
    );
}

/** Adds usage up per local day, tool and model, newest day first. */
export function summarize(usage: Usage[]): Row[] {
  const rows = new Map<string, Row>();
  for (const { time, calls = 1, ...u } of usage) {
    const day = time.toLocaleDateString("sv"); // YYYY-MM-DD in local time
    const key = `${day}|${u.tool}|${u.model}`;
    const row = rows.get(key) ?? { day, tool: u.tool, model: u.model, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 };
    row.calls += calls;
    row.input += u.input;
    row.output += u.output;
    row.cacheRead += u.cacheRead;
    row.cacheWrite += u.cacheWrite;
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.day.localeCompare(a.day));
}
