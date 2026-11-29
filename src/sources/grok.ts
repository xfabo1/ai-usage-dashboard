import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Usage } from "../usage.js";

const dir = join(process.env.GROK_HOME || join(homedir(), ".grok"), "sessions");

const readJson = (file: string): any => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
};

/** Grok Build keeps a usage.json in each session folder: totals per turn and model, not per call. */
export function readGrok(): Usage[] {
  if (!existsSync(dir)) return [];
  const seen = new Set<string>(); // a forked session may copy its parent's turns
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => basename(file) === "usage.json")
    .flatMap((file) => {
      // A subagent's tokens are already counted in its parent session.
      if (readJson(join(dir, dirname(file), "summary.json"))?.session_kind?.startsWith("subagent")) return [];
      return (readJson(join(dir, file))?.turns ?? []).flatMap((turn: any) =>
        Object.entries<any>(turn.modelUsage ?? {}).flatMap(([model, u]) => {
          const key = `${turn.endedAt}|${model}|${u.inputTokens}|${u.outputTokens}`;
          if (!turn.endedAt || seen.has(key)) return [];
          seen.add(key);
          const cacheRead = u.cachedReadTokens ?? 0;
          const cacheWrite = u.cacheCreationTokens ?? 0;
          return [{
            tool: "Grok",
            model,
            time: new Date(turn.endedAt),
            input: Math.max(0, (u.inputTokens ?? 0) - cacheRead - cacheWrite), // input counts cached tokens
            output: u.outputTokens ?? 0, // includes reasoning
            cacheRead,
            cacheWrite,
            calls: u.modelCalls ?? 1,
          }];
        }),
      );
    });
}
