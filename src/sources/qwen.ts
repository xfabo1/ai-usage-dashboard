import { homedir } from "node:os";
import { join } from "node:path";
import { readJsonl, type Usage } from "../usage.js";

const home = process.env.QWEN_RUNTIME_DIR || process.env.QWEN_HOME || join(homedir(), ".qwen");

/** Qwen Code records chats in ~/.qwen/projects/<project>/chats/<session>.jsonl. */
export function readQwen(): Usage[] {
  const seen = new Set<string>(); // a branched session copies its parent's records
  return readJsonl(join(home, "projects"))
    .flat()
    .flatMap((e) => {
      const u = e.usageMetadata;
      if (e.type !== "assistant" || !u || seen.has(e.uuid)) return [];
      seen.add(e.uuid);
      const prompt = u.promptTokenCount ?? 0;
      const cached = u.cachedContentTokenCount ?? 0;
      return [{
        tool: "Qwen Code",
        model: e.model ?? "unknown",
        time: new Date(e.timestamp),
        input: Math.max(0, prompt - cached),
        // Some providers count thinking inside the candidates, others beside them; the total settles it.
        output: u.totalTokenCount ? Math.max(0, u.totalTokenCount - prompt) : (u.candidatesTokenCount ?? 0),
        cacheRead: cached,
        cacheWrite: 0,
      }];
    });
}
