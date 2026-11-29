import { exec } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { readJsonl, type Usage } from "./usage.js";

/** One usage limit window, as reported by the tool's own provider. Times are epoch ms. */
export interface Limit {
  tool: string;
  name: string; // "5-hour", "Weekly", …
  usedPercent: number;
  resetsAt: number | null;
  windowMs: number;
  asOf: number; // when the provider reported it
  days?: { day: string; percent: number }[]; // weekly limits only, see splitByDay
}

export interface Limits {
  limits: Limit[];
  failed: string[]; // tools whose limits could not be read
}

const FIVE_HOURS = 5 * 3_600_000;
const WEEK = 7 * 24 * 3_600_000;

/** Runs a fixed CLI command (never user input). Rejects if the tool is missing or hangs. */
function run(command: string) {
  return new Promise<string>((resolve, reject) => {
    const child = exec(command, { cwd: tmpdir(), timeout: 60_000, windowsHide: true }, (err, stdout) =>
      err ? reject(err) : resolve(stdout),
    );
    child.stdin?.end();
  });
}

/** `claude -p /usage` is a built-in command (no model call): "Current session: 40% used · resets Nov 27, 9pm (…)". */
async function claudeLimits(): Promise<Limit[]> {
  const text = await run("claude -p /usage --no-session-persistence");
  const now = Date.now();
  const lines = text.matchAll(/^Current (session|week[^:]*): (\d+(?:\.\d+)?)% used(?:.*?resets ([^(\r\n]+))?/gm);
  return [...lines].map(([, window, used, reset]) => {
    const session = window === "session";
    const scope = window!.match(/\((?!all models)(.+)\)/)?.[1];
    return {
      tool: "Claude Code",
      name: session ? "5-hour" : scope ? `Weekly (${scope})` : "Weekly",
      usedPercent: Number(used),
      resetsAt: reset ? parseReset(reset.trim(), now) : null,
      windowMs: session ? FIVE_HOURS : WEEK,
      asOf: now,
    };
  });
}

/** "Nov 27, 9pm", "Dec 3, 6:30am" or "9pm", in this computer's time zone. */
function parseReset(text: string, now: number): number | null {
  const m = text.match(/^(?:([A-Z][a-z]{2}) (\d+),? (?:at )?)?(\d+)(?::(\d+))?\s*([ap]m)$/);
  if (!m) return null;
  const [, month, day, hour, minute, half] = m;
  const date = new Date(now);
  if (month) date.setMonth("JanFebMarAprMayJunJulAugSepOctNovDec".indexOf(month) / 3, Number(day));
  date.setHours((Number(hour) % 12) + (half === "pm" ? 12 : 0), Number(minute ?? 0), 0, 0);
  if (date.getTime() < now - 3_600_000) {
    if (month) date.setFullYear(date.getFullYear() + 1);
    else date.setDate(date.getDate() + 1);
  }
  return date.getTime();
}

/** `agy -p /usage` returns structured quota groups and uses no tokens. */
async function antigravityLimits(): Promise<Limit[]> {
  const json = JSON.parse(await run("agy -p /usage --output-format json --print-timeout 45s"));
  const now = Date.now();
  return json.command.data.groups.flatMap((g: any) =>
    g.buckets.map((b: any) => {
      const reset = Date.parse(b.reset_time);
      return {
        tool: "Antigravity",
        name: `${b.window === "5h" ? "5-hour" : "Weekly"} · ${g.name}`,
        usedPercent: (1 - b.remaining_fraction) * 100,
        resetsAt: reset > now ? reset : null, // unused windows report 1970
        windowMs: b.window === "5h" ? FIVE_HOURS : WEEK,
        asOf: now,
      };
    }),
  );
}

/** Codex writes the provider's limits into its session logs, so they are as fresh as its last use. */
async function codexLimits(): Promise<Limit[]> {
  const latest = readJsonl(join(homedir(), ".codex", "sessions"))
    .flat()
    .filter((e) => e.payload?.rate_limits?.primary)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .at(-1);
  if (!latest) return [];
  const { primary, secondary } = latest.payload.rate_limits;
  return [primary, secondary].filter(Boolean).map((w: any) => ({
    tool: "Codex",
    name: w.window_minutes === 300 ? "5-hour" : w.window_minutes === 10080 ? "Weekly" : `${w.window_minutes}-minute`,
    usedPercent: w.used_percent,
    resetsAt: w.resets_at * 1000,
    windowMs: w.window_minutes * 60_000,
    asOf: Date.parse(latest.timestamp),
  }));
}

/** Whether a model counts toward a limit: "Weekly (Opus)" or "Weekly · Gemini Models" cover only some. */
function counts(limit: Limit, model: string) {
  const scope = limit.name.match(/\((.+)\)|· (.+) [Mm]odels$/);
  const words = (scope?.[1] ?? scope?.[2])?.toLowerCase().split(/\s+and\s+|\s+/);
  return !words || words.some((w) => model.toLowerCase().includes(w));
}

/**
 * Estimates how much of a weekly limit each day used: the provider's percentage, split by each
 * day's share of the tokens logged since the window started. Providers report no daily figures.
 */
export function splitByDay(limit: Limit, usage: Usage[], now = Date.now()): Limit["days"] {
  const { resetsAt, windowMs, asOf, usedPercent } = limit;
  if (windowMs !== WEEK || resetsAt === null || resetsAt <= now || usedPercent <= 0) return undefined;
  const start = resetsAt - windowMs;
  const dayOf = (t: Date) => t.toLocaleDateString("sv");
  const tokens = new Map<string, number>();
  for (const d = new Date(start); dayOf(d) <= dayOf(new Date(asOf)); d.setDate(d.getDate() + 1)) tokens.set(dayOf(d), 0);
  let sum = 0;
  for (const u of usage) {
    const t = u.time.getTime();
    if (u.tool !== limit.tool || t < start || t > asOf || !counts(limit, u.model)) continue;
    const n = u.input + u.output + u.cacheRead + u.cacheWrite;
    tokens.set(dayOf(u.time), tokens.get(dayOf(u.time))! + n);
    sum += n;
  }
  return sum ? [...tokens].map(([day, n]) => ({ day, percent: (n / sum) * usedPercent })) : undefined;
}

let cache: { at: number; result: Promise<Limits> } | undefined;

/** All tools' limits, cached for 30 s so reloading the page doesn't keep starting the CLIs. */
export function readLimits(): Promise<Limits> {
  if (cache && Date.now() - cache.at < 30_000) return cache.result;
  const sources = { "Claude Code": claudeLimits, Codex: codexLimits, Antigravity: antigravityLimits };
  const result = Promise.all(
    Object.entries(sources).map(async ([tool, read]) => ({ tool, limits: await read().catch(() => [] as Limit[]) })),
  ).then((all) => ({
    limits: all.flatMap((r) => r.limits),
    failed: all.filter((r) => r.limits.length === 0).map((r) => r.tool),
  }));
  cache = { at: Date.now(), result };
  return result;
}
