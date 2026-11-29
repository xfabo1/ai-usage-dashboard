import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readJsonl, type Usage } from "../usage.js";

const dir = join(homedir(), ".gemini", "tmp");

/**
 * Gemini CLI records chats in ~/.gemini/tmp/<project>/chats/, as .jsonl (older versions: one .json
 * per session). Replies of type "gemini" carry token counts; a reply is written again when updated.
 */
export function readGemini(): Usage[] {
  if (!existsSync(dir)) return [];
  const oldSessions = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => /chats[\\/].*\.json$/.test(file))
    .flatMap((file) => {
      try {
        return JSON.parse(readFileSync(join(dir, file), "utf8")).messages ?? [];
      } catch {
        return [];
      }
    });
  const replies = new Map<string, any>(); // the last copy of each reply wins
  for (const e of [...oldSessions, ...readJsonl(dir).flat()]) {
    if (e?.type === "gemini" && e.tokens) replies.set(e.id, e);
  }
  return [...replies.values()].map((e) => {
    const t = e.tokens;
    const cached = t.cached ?? 0;
    return {
      tool: "Gemini CLI",
      model: e.model ?? "unknown",
      time: new Date(e.timestamp),
      input: Math.max(0, (t.input ?? 0) - cached) + (t.tool ?? 0), // input counts cached tokens
      output: (t.output ?? 0) + (t.thoughts ?? 0),
      cacheRead: cached,
      cacheWrite: 0,
    };
  });
}
