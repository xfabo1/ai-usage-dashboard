#!/usr/bin/env node
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { exec } from "node:child_process";
import { fileURLToPath } from "node:url";
import { summarize } from "./usage.js";
import { readClaude } from "./sources/claude.js";
import { readCodex } from "./sources/codex.js";
import { readAntigravity } from "./sources/antigravity.js";

const port = 4319;
const url = `http://127.0.0.1:${port}`;
const root = fileURLToPath(new URL("./web", import.meta.url));

const app = new Hono()
  .get("/api/usage", (c) => c.json(summarize([...readClaude(), ...readCodex(), ...readAntigravity()])))
  .use("*", serveStatic({ root }));

// Opens the default browser: Windows uses `start`, macOS `open`, Linux `xdg-open`.
const openCommand = { win32: 'start ""', darwin: "open" }[process.platform as string] ?? "xdg-open";

serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, () => {
  console.log(`AI Usage Dashboard running at ${url}`);
  exec(`${openCommand} ${url}`);
});
