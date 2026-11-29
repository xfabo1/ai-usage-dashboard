#!/usr/bin/env node
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { exec } from "node:child_process";
import { fileURLToPath } from "node:url";
import { summarize } from "./usage.js";
import { readLimits, splitByDay } from "./limits.js";
import { readClaude } from "./sources/claude.js";
import { readCodex } from "./sources/codex.js";
import { readAntigravity } from "./sources/antigravity.js";
import { readCopilot } from "./sources/copilot.js";
import { readGemini } from "./sources/gemini.js";
import { readQwen } from "./sources/qwen.js";
import { readGrok } from "./sources/grok.js";
import { readOpencode } from "./sources/opencode.js";

const port = 4319;
const url = `http://127.0.0.1:${port}`;
const root = fileURLToPath(new URL("./web", import.meta.url));

const sources = [readClaude, readCodex, readAntigravity, readCopilot, readGemini, readQwen, readGrok, readOpencode];
const readUsage = () => sources.flatMap((read) => read());

const app = new Hono()
  // Only answer requests addressed to this machine (blocks DNS rebinding from other websites).
  .use("*", async (c, next) => {
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(c.req.header("host") ?? "")) return c.text("Forbidden", 403);
    await next();
  })
  .get("/api/limits", async (c) => {
    const { limits, failed } = await readLimits();
    const usage = readUsage();
    return c.json({ limits: limits.map((l) => ({ ...l, days: splitByDay(l, usage) })), failed });
  })
  .get("/api/usage", (c) => c.json(summarize(readUsage())))
  .use("*", serveStatic({ root }));

// Opens the default browser: Windows uses `start`, macOS `open`, Linux `xdg-open`.
const openCommand = { win32: 'start ""', darwin: "open" }[process.platform as string] ?? "xdg-open";

const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, () => {
  console.log(`AI Usage Dashboard running at ${url}`);
  exec(`${openCommand} ${url}`);
});

server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code !== "EADDRINUSE") throw err;
  console.log(`Port ${port} is already in use. If the dashboard is already running, it is at ${url}`);
  exec(`${openCommand} ${url}`, () => process.exit(1));
});
