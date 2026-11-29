import type { Row } from "../src/usage";

export type { Row };
export type Metric = "total" | "input" | "output" | "cacheRead" | "cacheWrite" | "calls";
export type Grain = "day" | "week" | "month";
export type Series = { key: string; name: string; color: string };

/**
 * Each tool keeps its color everywhere, whatever is filtered. The four tool colors are
 * colorblind-safe as any pair. A model chart shows at most three of them plus gray "Other".
 * `limits: false` marks a tool whose plan limits are not read, so it gets no limit card.
 * `optional` tools appear only when they have usage, in gray, and share one "Other tools" series
 * in the by-tool chart.
 */
export const TOOLS = [
  { name: "Claude Code", color: "var(--series-2)", path: "~/.claude/projects", limits: true },
  { name: "Codex", color: "var(--series-1)", path: "~/.codex/sessions", limits: true },
  { name: "Antigravity", color: "var(--series-3)", path: "~/.gemini/antigravity-cli/conversations", limits: true },
  { name: "Copilot CLI", color: "var(--series-4)", path: "~/.copilot/session-store.db", limits: false },
  { name: "Gemini CLI", color: "var(--series-other)", path: "~/.gemini/tmp", limits: false, optional: true },
  { name: "Qwen Code", color: "var(--series-other)", path: "~/.qwen/projects", limits: false, optional: true },
  { name: "Grok", color: "var(--series-other)", path: "~/.grok/sessions", limits: false, optional: true },
  { name: "opencode", color: "var(--series-other)", path: "~/.local/share/opencode/opencode.db", limits: false, optional: true },
];

/** The tools to list: the main ones always, optional ones once they have usage. */
export const shownTools = (rows: Row[]) => TOOLS.filter((t) => !t.optional || rows.some((r) => r.tool === t.name));
const SLOTS = ["var(--series-1)", "var(--series-2)", "var(--series-3)"];
export const OTHER = "var(--series-other)";

export const METRICS: { id: Metric; label: string; hint: string }[] = [
  { id: "total", label: "All tokens", hint: "" },
  { id: "input", label: "Input", hint: "new prompt tokens" },
  { id: "output", label: "Output", hint: "incl. thinking" },
  { id: "cacheRead", label: "Cache read", hint: "reused from cache" },
  { id: "cacheWrite", label: "Cache write", hint: "stored in cache" },
];
/** What the chart can show: the token types plus the number of model calls. */
export const MEASURES: { id: Metric; label: string }[] = [...METRICS, { id: "calls", label: "Model calls" }];

export const RANGES = [
  { id: 7, label: "7 days" },
  { id: 30, label: "30 days" },
  { id: 90, label: "90 days" },
  { id: 0, label: "All time" },
];
export const GRAINS: { id: Grain; label: string }[] = [
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
];

export const total = (r: Pick<Row, "input" | "output" | "cacheRead" | "cacheWrite">) => r.input + r.output + r.cacheRead + r.cacheWrite;
export const value = (r: Row, m: Metric) => (m === "total" ? total(r) : r[m]);
/** "tokens", "output tokens", "model calls"… */
export const unitOf = (m: Metric) => (m === "total" ? "tokens" : m === "calls" ? "model calls" : `${METRICS.find((x) => x.id === m)!.label.toLowerCase()} tokens`);
export const sum = (rows: Row[], f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0);

/**
 * The 3 biggest models get colors; the rest are "Other". A model keeps its color for good
 * (remembered in the browser), even when another model overtakes it.
 */
export function modelSeries(rows: Row[]): Series[] {
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(r.model, (totals.get(r.model) ?? 0) + total(r));
  const models = [...totals.keys()].sort((a, b) => totals.get(b)! - totals.get(a)! || a.localeCompare(b));
  const top = models.slice(0, 3);
  let saved: Record<string, number> = {};
  try {
    saved = JSON.parse(localStorage.getItem("model-colors") ?? "{}");
  } catch {} // storage blocked or corrupt: colors are just not remembered
  const slots: Record<string, number> = {};
  for (const m of top) if ([0, 1, 2].includes(saved[m]!) && !Object.values(slots).includes(saved[m]!)) slots[m] = saved[m]!;
  for (const m of top) slots[m] ??= [0, 1, 2].find((s) => !Object.values(slots).includes(s))!;
  try {
    localStorage.setItem("model-colors", JSON.stringify({ ...saved, ...slots }));
  } catch {}
  const series = top.map((m) => ({ key: m, name: m, color: SLOTS[slots[m]!]! }));
  if (models.length > 3) series.push({ key: "Other", name: models.length === 4 ? "1 other model" : `${models.length - 3} other models`, color: OTHER });
  return series;
}

// Dates are local YYYY-MM-DD strings, the same format the server uses.
const toDate = (day: string) => new Date(`${day}T00:00:00`);
const toDay = (d: Date) => d.toLocaleDateString("sv");
export const today = () => toDay(new Date());
export function addDays(day: string, n: number) {
  const d = toDate(day);
  d.setDate(d.getDate() + n);
  return toDay(d);
}

/** The bucket a day falls into: the day itself, its Monday, or the 1st of its month. */
export function bucketOf(day: string, grain: Grain) {
  if (grain === "day") return day;
  if (grain === "month") return `${day.slice(0, 7)}-01`;
  return addDays(day, -((toDate(day).getDay() + 6) % 7));
}

/** Every bucket from start to end, so empty periods still show up. */
export function buckets(start: string, end: string, grain: Grain) {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const b = bucketOf(d, grain);
    if (out.at(-1) !== b) out.push(b);
  }
  return out;
}

const fmt = (day: string, o: Intl.DateTimeFormatOptions) => toDate(day).toLocaleDateString("en", o);

/** Short axis label: "Nov 24" or "Nov 2026". */
export function shortLabel(bucket: string, grain: Grain) {
  return grain === "month" ? fmt(bucket, { month: "short", year: "numeric" }) : fmt(bucket, { month: "short", day: "numeric" });
}

/** Full label with the real dates a week or month covers inside the selected period, e.g. "Nov 24 – 27, 2026 (so far)". */
export function longLabel(bucket: string, grain: Grain, start: string, end: string) {
  if (grain === "day") return fmt(bucket, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const last = grain === "week" ? addDays(bucket, 6) : addDays(bucketOf(addDays(bucket, 31), "month"), -1);
  const from = bucket < start ? start : bucket;
  const to = last > end ? end : last;
  const withYear = { month: "short", day: "numeric", year: "numeric" } as const;
  const range = from === to
    ? fmt(from, withYear)
    : from.slice(0, 4) !== to.slice(0, 4) // across New Year: show both years
      ? `${fmt(from, withYear)} – ${fmt(to, withYear)}`
      : `${fmt(from, { month: "short", day: "numeric" })} – ${from.slice(0, 7) === to.slice(0, 7) ? Number(to.slice(8)) : fmt(to, { month: "short", day: "numeric" })}, ${to.slice(0, 4)}`;
  const note = last > end && end === today() ? " (so far)" : from !== bucket || to !== last ? " (partial)" : "";
  return range + note;
}

export const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format;
export const full = new Intl.NumberFormat("en").format;
