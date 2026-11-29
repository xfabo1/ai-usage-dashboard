import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Usage } from "../usage.js";

const file = join(homedir(), ".copilot", "session-store.db");

/** GitHub Copilot CLI keeps one row per model call in a SQLite table. */
export function readCopilot(): Usage[] {
  if (!existsSync(file)) return [];
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare("SELECT model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, created_at FROM assistant_usage_events").all() as any[];
    return rows.map((r) => {
      const cacheRead = r.cache_read_tokens ?? 0;
      const cacheWrite = r.cache_write_tokens ?? 0;
      return {
        tool: "Copilot CLI",
        model: r.model,
        // The column's default, datetime('now'), is UTC without saying so.
        time: new Date(r.created_at.includes("T") ? r.created_at : `${r.created_at.replace(" ", "T")}Z`),
        input: Math.max(0, (r.input_tokens ?? 0) - cacheRead - cacheWrite), // Copilot counts cached tokens inside input
        output: r.output_tokens ?? 0, // includes reasoning
        cacheRead,
        cacheWrite,
      };
    });
  } catch {
    return []; // no such table (older version) or an unreadable file
  } finally {
    db?.close();
  }
}
