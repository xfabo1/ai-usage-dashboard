import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Usage } from "../usage.js";

const file = join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "opencode", "opencode.db");

/** opencode 1.x keeps each message as JSON in the "message" table of one SQLite database. */
export function readOpencode(): Usage[] {
  if (!existsSync(file)) return [];
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const seen = new Set<string>(); // a forked session copies its messages
    return (db.prepare("SELECT data FROM message").all() as any[]).flatMap((row) => {
      const m = JSON.parse(row.data);
      const t = m.tokens;
      if (m.role !== "assistant" || !t) return [];
      const usage = {
        tool: "opencode",
        model: m.modelID ?? "unknown",
        time: new Date(m.time.created),
        input: t.input ?? 0, // already without cached tokens
        output: (t.output ?? 0) + (t.reasoning ?? 0),
        cacheRead: t.cache?.read ?? 0,
        cacheWrite: t.cache?.write ?? 0,
      };
      const key = JSON.stringify(usage);
      if (seen.has(key) || usage.input + usage.output + usage.cacheRead + usage.cacheWrite === 0) return [];
      seen.add(key);
      return [usage];
    });
  } catch {
    return []; // a newer, unknown layout or an unreadable file
  } finally {
    db?.close();
  }
}
