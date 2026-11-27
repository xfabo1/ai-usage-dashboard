import { homedir } from "node:os";
import { join } from "node:path";
import { readJsonl, type Usage } from "../usage.js";

/** Claude Code logs every reply in ~/.claude/projects/<project>/<session>.jsonl */
export function readClaude(): Usage[] {
  const seen = new Set<string>(); // the same reply is written several times
  return readJsonl(join(homedir(), ".claude", "projects"))
    .flat()
    .flatMap((e) => {
      const u = e.message?.usage;
      const id = `${e.message?.id}:${e.requestId}`;
      if (e.type !== "assistant" || !u || e.message.model === "<synthetic>" || seen.has(id)) return [];
      seen.add(id);
      return [{
        tool: "Claude Code",
        model: e.message.model,
        time: new Date(e.timestamp),
        input: u.input_tokens ?? 0,
        output: u.output_tokens ?? 0,
        cacheRead: u.cache_read_input_tokens ?? 0,
        cacheWrite: u.cache_creation_input_tokens ?? 0,
      }];
    });
}
