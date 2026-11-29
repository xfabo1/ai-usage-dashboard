import { Fragment, useCallback, useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { PeriodTable, StackedColumns, type ChartData } from "./Chart";
import {
  GRAINS, MEASURES, METRICS, OTHER, RANGES, TOOLS, addDays, bucketOf, buckets, compact, full, longLabel, modelSeries, shortLabel,
  shownTools, sum, today, total, unitOf, value, type Grain, type Metric, type Row, type Series,
} from "./data";
import { LimitsView } from "./Limits";
import type { Limits } from "../src/limits";
import "./style.css";

const ALL = "All tools";
const LIMITS = "Limits";
const TAB_NAMES = [LIMITS, ALL, ...TOOLS.map((t) => t.name)];
const tabNames = (rows: Row[]) => [LIMITS, ALL, ...shownTools(rows).map((t) => t.name)];

/** View settings live in the URL (#tab=Codex&days=7…), so a refresh or a shared link keeps them. */
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const pick = <T,>(list: readonly T[], v: T, fallback: T) => (list.includes(v) ? v : fallback);
  const days = pick(RANGES.map((r) => r.id), p.has("days") ? Number(p.get("days")) : 30, 30);
  return {
    tab: pick(TAB_NAMES, p.get("tab") ?? "", LIMITS),
    days,
    grain: pick(GRAINS.map((g) => g.id), p.get("group") as Grain, days === 0 ? "week" : "day"),
    metric: pick(MEASURES.map((m) => m.id), p.get("tokens") as Metric, "total"),
    model: p.get("model") ?? "",
    asTable: p.get("view") === "table",
  };
}

function App() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [status, setStatus] = useState<"loading" | "ok" | "error">("loading");
  const [updated, setUpdated] = useState<Date | null>(null);
  const [view, setView] = useState(readHash);
  const [limits, setLimits] = useState<Limits | null>(null);
  const set = <K extends keyof typeof view>(key: K, v: (typeof view)[K]) => setView((s) => ({ ...s, [key]: v }));

  useEffect(() => {
    const { tab, days, grain, metric, model, asTable } = view;
    const hash = new URLSearchParams({ tab, days: String(days), group: grain, tokens: metric, view: asTable ? "table" : "chart" });
    if (model) hash.set("model", model);
    history.replaceState(null, "", `#${hash}`);
  }, [view]);

  const load = useCallback(() => {
    setStatus("loading");
    fetch("/api/limits")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setLimits)
      .catch(() => setLimits((old) => old ?? { limits: [], failed: TOOLS.map((t) => t.name) }));
    fetch("/api/usage")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data: Row[]) => {
        setRows(data);
        setUpdated(new Date());
        setStatus("ok");
      })
      .catch(() => setStatus("error"));
  }, []);
  useEffect(load, [load]);

  const time = updated?.toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" });

  if (!rows) {
    return (
      <main className="page center">
        {status === "error" ? <ErrorBox onRetry={load} /> : <p className="muted" role="status">Reading usage from your AI tools…</p>}
      </main>
    );
  }

  if (!tabNames(rows).includes(view.tab)) setView({ ...view, tab: LIMITS, model: "" });
  const tool = TOOLS.find((t) => t.name === view.tab);
  const toolRows = tool ? rows.filter((r) => r.tool === tool.name) : rows;
  const models = [...new Set(toolRows.map((r) => r.model))].sort();
  const model = models.includes(view.model) ? view.model : "";

  return (
    <main className="page">
      <header className="header">
        <div>
          <h1>AI Usage</h1>
          <p className="muted">Token usage from the AI coding tools on this computer</p>
        </div>
        <div className="header-actions">
          <span className="muted" role="status">
            {status === "loading" ? "Refreshing…" : status === "error" ? `Refresh failed · last updated ${time}` : `Updated ${time}`}
          </span>
          <button className="button" onClick={load} disabled={status === "loading"}>Refresh</button>
        </div>
      </header>

      {status === "error" && <ErrorBox onRetry={load} />}

      <Tabs rows={rows} days={view.days} tab={view.tab} onChange={(t) => setView((s) => ({ ...s, tab: t, model: "" }))} />

      <div role="tabpanel" id="panel" aria-labelledby={`tab-${tabNames(rows).indexOf(view.tab)}`} className="panel" aria-busy={status === "loading"}>
        {view.tab === LIMITS ? (
          <LimitsView data={limits} rows={rows} />
        ) : toolRows.length === 0 ? (
          <section className="card empty">
            <h2>No {tool?.name ?? "AI"} usage found</h2>
            <p className="muted">
              {tool ? <>Looked for logs in <code>{tool.path}</code>. Use {tool.name} once, then press Refresh.</> : "None of the supported tools has logs on this computer yet."}
            </p>
          </section>
        ) : (
          <>
            <div className="filters">
              <Segmented label="Period" value={view.days} options={RANGES} onChange={(days) => setView((s) => ({ ...s, days, grain: s.grain === "day" && spanDays(toolRows, days) > 120 ? "week" : s.grain }))} />
              {tool && models.length > 1 && (
                <Select label="Model" value={model} onChange={(v) => set("model", v)}
                  options={[{ id: "", label: "All models" }, ...models.map((m) => ({ id: m, label: m }))]} />
              )}
            </div>
            <Dashboard rows={toolRows} tool={tool} model={model} view={view} set={set} setView={setView} />
          </>
        )}
      </div>
    </main>
  );
}

type View = ReturnType<typeof readHash>;

/** How many days a period covers (all time: since the first logged day). */
function spanDays(rows: Row[], days: number) {
  if (days) return days;
  const first = rows.map((r) => r.day).sort()[0];
  return first ? Math.round((Date.now() - new Date(first).getTime()) / 86_400_000) : 0;
}

function Dashboard({ rows, tool, model, view, set, setView }: {
  rows: Row[];
  tool?: (typeof TOOLS)[number];
  model: string;
  view: View;
  set: <K extends keyof View>(key: K, v: View[K]) => void;
  setView: (f: (s: View) => View) => void;
}) {
  const { days, grain, metric, asTable } = view;
  const end = today();
  const start = days ? addDays(end, 1 - days) : (rows.map((r) => r.day).sort()[0] ?? end);
  const scoped = model ? rows.filter((r) => r.model === model) : rows;
  const current = scoped.filter((r) => r.day >= start && r.day <= end);
  const previous = days ? scoped.filter((r) => r.day >= addDays(start, -days) && r.day < start) : null;
  const periodText = days ? `the last ${days} days` : "all time";

  const keyOf = (r: Row) => (tool ? r.model : r.tool);

  // All tools: one series per tool. One tool: its 3 biggest models + "Other". The table lists every model.
  const toolSeries: Series[] = TOOLS.filter((t) => rows.some((r) => r.tool === t.name)).map((t) => ({ key: t.name, name: t.name, color: t.color }));
  // In the chart, optional tools share one gray series; it goes last, where unmatched rows are counted.
  const extras = toolSeries.filter((s) => s.color === OTHER);
  const grouped = extras.length > 1 ? [...toolSeries.filter((s) => s.color !== OTHER), { key: "Other tools", name: "Other tools", color: OTHER }] : toolSeries;
  const colored = tool ? modelSeries(rows) : grouped;
  const colorOf = (r: Row) => (tool ? colored.find((s) => s.key === r.model)?.color ?? OTHER : TOOLS.find((t) => t.name === r.tool)!.color);
  const chartSeries: Series[] = model ? [{ key: model, name: model, color: colorOf(current[0] ?? scoped[0]!) }] : colored;
  const usedModels = [...new Set(current.map((r) => r.model))]
    .map((m) => ({ m, t: sum(current.filter((r) => r.model === m), total) }))
    .sort((a, b) => b.t - a.t);
  const tableSeries: Series[] = tool && !model
    ? usedModels.map(({ m }) => ({ key: m, name: m, color: colored.find((s) => s.key === m)?.color ?? OTHER }))
    : (model ? chartSeries : tool ? colored : toolSeries).filter((s) => current.some((r) => keyOf(r) === s.key) || s.key === model);

  const periods = buckets(start, end, grain);
  const matrix = (series: Series[], keyOf: (r: Row) => string): ChartData => {
    const values = periods.map(() => series.map(() => 0));
    for (const r of current) {
      const i = series.findIndex((s) => s.key === keyOf(r));
      values[periods.indexOf(bucketOf(r.day, grain))]![i >= 0 ? i : series.length - 1]! += value(r, metric);
    }
    return { labels: periods.map((p) => shortLabel(p, grain)), longLabels: periods.map((p) => longLabel(p, grain, start, end)), series, values };
  };
  const unit = unitOf(metric);
  const grainLabel = GRAINS.find((g) => g.id === grain)!.label;

  return (
    <>
      <Tiles current={current} previous={previous} days={days} />

      <section className="card">
        <div className="card-head">
          <div>
            <h2>{unit[0]!.toUpperCase() + unit.slice(1)} per {grain}</h2>
            <p className="muted">{model ? model : tool ? "By model" : "By tool"}, {periodText}</p>
          </div>
          <div className="toolbar">
            <Segmented label="Group by" hideLabel value={grain} options={GRAINS} onChange={(v) => set("grain", v)} />
            <Select label="Measure" hideLabel value={metric} options={MEASURES} onChange={(v) => set("metric", v as Metric)} />
            <Segmented label="View" hideLabel value={asTable} options={[{ id: false, label: "Chart" }, { id: true, label: "Table" }]} onChange={(v) => set("asTable", v)} />
          </div>
        </div>
        {current.length === 0 ? (
          <div className="empty">
            <p className="muted">No usage in {periodText}.</p>
            {days > 0 && <button className="button" onClick={() => setView((s) => ({ ...s, days: 0, grain: s.grain === "day" && spanDays(rows, 0) > 120 ? "week" : s.grain }))}>Show all time</button>}
          </div>
        ) : sum(current, (r) => value(r, metric)) === 0 ? (
          <div className="empty">
            <p className="muted">No {unit} in {periodText}.</p>
            <button className="button" onClick={() => set("metric", "total")}>Show all tokens</button>
          </div>
        ) : asTable ? (
          <PeriodTable {...matrix(tableSeries, keyOf)} periodName={grainLabel} unit={unit} />
        ) : (
          <>
            {chartSeries.length > 1 && (
              <ul className="legend" aria-label="Legend">
                {chartSeries.map((s) => <li key={s.key}><span className="swatch" style={{ background: s.color }} />{s.name}</li>)}
              </ul>
            )}
            <StackedColumns key={[view.tab, model, days, grain, metric].join("|")} {...matrix(chartSeries, model ? () => model : keyOf)} unit={unit} />
          </>
        )}
      </section>

      {current.length > 0 && <Breakdown rows={current} showTool={!tool} colorOf={colorOf} />}
    </>
  );
}

function Tiles({ current, previous, days }: { current: Row[]; previous: Row[] | null; days: number }) {
  const now = sum(current, total);
  const before = previous ? sum(previous, total) : 0;
  const change = previous && before > 0 ? Math.round(((now - before) / before) * 100) : null;
  const cached = now ? Math.round((sum(current, (r) => r.cacheRead) / now) * 100) : 0;

  return (
    <section className="tiles" aria-label="Totals">
      <Tile label="Total tokens" value={now} hero>
        <span>{change !== null ? `${change >= 0 ? "↑" : "↓"} ${Math.abs(change)}% vs previous ${days} days` : previous ? `No usage in the previous ${days} days` : "Across all time"}</span>
        {now > 0 && <span>{cached}% were cache reads</span>}
      </Tile>
      <Tile label="Model calls" value={sum(current, (r) => r.calls)}>requests sent</Tile>
      {METRICS.slice(1).map((m) => (
        <Tile key={m.id} label={m.label} value={sum(current, (r) => r[m.id as Exclude<Metric, "total" | "calls">])}>{m.hint}</Tile>
      ))}
    </section>
  );
}

function Tile({ label, value: v, hero, children }: { label: string; value: number; hero?: boolean; children: ReactNode }) {
  return (
    <div className={hero ? "tile hero" : "tile"}>
      <div className="tile-label">{label}</div>
      <div className={hero ? "hero-value" : "tile-value"} title={full(v)}>
        <span aria-hidden="true">{compact(v)}</span>
        <span className="sr-only">{full(v)}</span>
      </div>
      <div className="tile-hint">{children}</div>
    </div>
  );
}

function Breakdown({ rows, showTool, colorOf }: { rows: Row[]; showTool: boolean; colorOf: (r: Row) => string }) {
  const [open, setOpen] = useState<string | null>(null);
  const grouped = new Map<string, Row>();
  for (const r of rows) {
    const key = `${r.tool}|${r.model}`;
    const g = grouped.get(key) ?? { ...r, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 };
    g.input += r.input;
    g.output += r.output;
    g.cacheRead += r.cacheRead;
    g.cacheWrite += r.cacheWrite;
    g.calls += r.calls;
    grouped.set(key, g);
  }
  const list = [...grouped.values()].sort((a, b) => total(b) - total(a));
  const all = sum(rows, total);
  const cell = (v: number) => <td className={v ? "num wide-only" : "num zero wide-only"}>{full(v)}</td>;
  const details = (r: Row): [string, number][] => [["Calls", r.calls], ...METRICS.slice(1).map((m): [string, number] => [m.label, r[m.id as Exclude<Metric, "total" | "calls">]])];

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>By model</h2>
          <p className="muted">{list.length > 1 ? "All token types, biggest first" : "All token types"}</p>
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Model</th>
              <th className="num">Total</th>
              <th className="share-col">Share</th>
              <th className="num wide-only">Calls</th>
              {METRICS.slice(1).map((m) => <th key={m.id} className="num wide-only">{m.label}</th>)}
              <th className="narrow-only"><span className="sr-only">Details</span></th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => {
              const share = all ? total(r) / all : 0;
              const id = r.tool + r.model;
              return (
                <Fragment key={id}>
                <tr>
                  <td>
                    <div className="model-cell">
                      <span className="swatch" style={{ background: colorOf(r) }} />
                      <div>
                        <div className="strong">{r.model}</div>
                        {showTool && <div className="muted small">{r.tool}</div>}
                      </div>
                    </div>
                  </td>
                  <td className="num strong">{full(total(r))}</td>
                  <td className="share-col">
                    <div className="share">
                      <div className="share-track" aria-hidden="true"><div className="share-fill" style={{ width: `${share * 100}%` }} /></div>
                      <span className="num">{Math.round(share * 100)}%</span>
                    </div>
                  </td>
                  {cell(r.calls)}
                  {cell(r.input)}
                  {cell(r.output)}
                  {cell(r.cacheRead)}
                  {cell(r.cacheWrite)}
                  <td className="narrow-only">
                    <button className="icon-button" aria-expanded={open === id} aria-label={`Details for ${r.model}`} onClick={() => setOpen(open === id ? null : id)}>
                      {open === id ? "−" : "+"}
                    </button>
                  </td>
                </tr>
                {open === id && (
                  <tr className="details-row narrow-only">
                    <td colSpan={4}>
                      <dl>
                        {details(r).map(([label, v]) => (
                          <div key={label}><dt>{label}</dt><dd className="num">{full(v)}</dd></div>
                        ))}
                      </dl>
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Tabs({ rows, days, tab, onChange }: { rows: Row[]; days: number; tab: string; onChange: (t: string) => void }) {
  const start = days ? addDays(today(), 1 - days) : "";
  const names = tabNames(rows);
  const tokens = (name: string) => sum(rows.filter((r) => (name === ALL || r.tool === name) && r.day >= start), total);
  return (
    <div className="tabs" role="tablist" aria-label="Tools" onKeyDown={(e) => rovingKeys(e, names.indexOf(tab), names.length, (i) => onChange(names[i]!))}>
      {names.map((name, i) => {
        const tool = TOOLS.find((t) => t.name === name);
        return (
          <button key={name} id={`tab-${i}`} role="tab" aria-selected={tab === name} aria-controls="panel" tabIndex={tab === name ? 0 : -1} className="tab" onClick={() => onChange(name)}>
            {tool && <span className="swatch" style={{ background: tool.color }} />}
            {name}
            {name !== LIMITS && <span className="tab-count">{compact(tokens(name))}</span>}
          </button>
        );
      })}
    </div>
  );
}

function Segmented<T extends string | number | boolean>({ label, hideLabel, value: current, options, onChange }: {
  label: string;
  hideLabel?: boolean;
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const index = options.findIndex((o) => o.id === current);
  return (
    <div className="control">
      {!hideLabel && <span className="filter-label" aria-hidden="true">{label}</span>}
      <div className="segmented" role="radiogroup" aria-label={label} onKeyDown={(e) => rovingKeys(e, index, options.length, (i) => onChange(options[i]!.id))}>
        {options.map((o) => (
          <button key={String(o.id)} role="radio" aria-checked={o.id === current} tabIndex={o.id === current ? 0 : -1} className="segment" onClick={() => onChange(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Select({ label, hideLabel, value: current, options, onChange }: {
  label: string;
  hideLabel?: boolean;
  value: string;
  options: { id: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <label className="control">
      <span className={hideLabel ? "sr-only" : "filter-label"}>{label}</span>
      <select className="select" value={current} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  );
}

/** Arrow keys, Home and End move the selection (and focus) inside a tab list or radio group. */
function rovingKeys(e: KeyboardEvent<HTMLElement>, index: number, count: number, select: (i: number) => void) {
  const moves: Record<string, number> = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: count - 1 };
  if (!(e.key in moves)) return;
  e.preventDefault();
  const next = (moves[e.key]! + count) % count;
  select(next);
  (e.currentTarget.querySelectorAll("button")[next] as HTMLElement | undefined)?.focus();
}

function ErrorBox({ onRetry }: { onRetry: () => void }) {
  return (
    <section className="card error" role="alert">
      <h2>Can't reach the dashboard server</h2>
      <p className="muted">Make sure <code>ai-usage</code> is still running in your terminal, then try again.</p>
      <button className="button" onClick={onRetry}>Try again</button>
    </section>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
