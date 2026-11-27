import { homedir } from "node:os";
import { join } from "node:path";
import { readJsonl, type Usage } from "../usage.js";

/** Codex logs sessions in ~/.codex/sessions/YYYY/MM/DD/*.jsonl, one token_usage_record per response. */
export function readCodex(): Usage[] {
  const seen = new Set<string>();
  return readJsonl(join(homedir(), ".codex", "sessions")).flatMap((lines) => {
    let model = "unknown"; // the record has no model; it comes from the latest turn_context
    return lines.flatMap((e) => {
      if (e.type === "turn_context") model = e.payload.model;
      if (e.type !== "token_usage_record" || seen.has(e.payload.response_id)) return [];
      seen.add(e.payload.response_id);
      const u = e.payload.usage;
      return [{
        tool: "Codex",
        model,
        time: new Date(e.timestamp),
        input: u.input_tokens - u.cached_input_tokens, // Codex counts cached tokens inside input
        output: u.output_tokens,
        cacheRead: u.cached_input_tokens,
        cacheWrite: u.cache_write_input_tokens ?? 0,
      }];
    });
  });
}
