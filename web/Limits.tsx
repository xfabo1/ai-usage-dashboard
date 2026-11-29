import type { Limit, Limits } from "../src/limits";
import { TOOLS, bucketOf, compact, full, shownTools, sum, today, total, type Row } from "./data";

const when = (t: number) =>
  new Date(t).toLocaleString("en", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function span(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const d = Math.floor(minutes / 1440), h = Math.floor((minutes % 1440) / 60), m = minutes % 60;
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

type Level = "ok" | "warning" | "critical";
const STATUS: Record<Level, string> = { ok: "✓ OK", warning: "▲ Watch", critical: "■ At risk" };

/**
 * Where this window is heading if the average pace since it started continues.
 * No estimate in the first 5% of a window, where the pace means little.
 */
function forecast(l: Limit, now: number): { level: Level; used: number; text: string } {
  if (l.resetsAt !== null && l.resetsAt <= now) return { level: "ok", used: 0, text: "Window has reset since the last report." };
  const used = l.usedPercent;
  if (used >= 100) return { level: "critical", used, text: "Limit reached." };
  const level: Level = used >= 90 ? "critical" : used >= 75 ? "warning" : "ok";
  if (used <= 0) return { level, used, text: "Nothing used in this window." };
  if (l.resetsAt === null) return { level, used, text: "No reset time reported." };
  const elapsed = l.windowMs - (l.resetsAt - l.asOf);
  if (elapsed < l.windowMs * 0.05) return { level, used, text: "Too early in this window to estimate." };
  const hitsAt = l.asOf + ((100 - used) / used) * elapsed;
  if (hitsAt >= l.resetsAt) {
    return { level, used, text: `At this pace about ${Math.round((used * l.windowMs) / elapsed)}% by reset, so you won't hit it.` };
  }
  return {
    level: level === "ok" ? "warning" : level,
    used,
    text: hitsAt <= now ? "At the last reported pace you may have reached it." : `At this pace you hit the limit in ${span(hitsAt - now)} (${when(hitsAt)}).`,
  };
}

const percent = (v: number) => (v === 0 ? "0%" : v < 0.1 ? "<0.1%" : `${v.toFixed(1)}%`);

/** Estimated share of a weekly limit per day since it last reset. Bars compare the days with each other. */
function Days({ days }: { days: NonNullable<Limit["days"]> }) {
  const max = Math.max(...days.map((d) => d.percent));
  return (
    <div className="days">
      <p className="muted small">Per day since the last reset (estimate)</p>
      <ul>
        {days.map((d) => (
          <li key={d.day}>
            <span>{new Date(`${d.day}T00:00:00`).toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric" })}</span>
            <div className="share-track" aria-hidden="true"><div className="share-fill" style={{ width: `${(d.percent / max) * 100}%` }} /></div>
            <span className="num">{percent(d.percent)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LimitsView({ data, rows }: { data: Limits | null; rows: Row[] }) {
  const now = Date.now();
  const day = today();
  const periods = [
    { label: "Today", from: day },
    { label: "This week", from: bucketOf(day, "week") },
    { label: "This month", from: bucketOf(day, "month") },
  ];

  return (
    <>
      <section className="limit-grid" aria-label="Plan limits">
        {data === null ? (
          <p className="muted" role="status">Asking each tool for its limits. This takes a few seconds…</p>
        ) : (
          TOOLS.filter((t) => t.limits).map((tool) => {
            const limits = data.limits.filter((l) => l.tool === tool.name);
            const asOf = limits[0]?.asOf;
            return (
              <article className="card" key={tool.name}>
                <div>
                  <h2><span className="swatch" style={{ background: tool.color }} /> {tool.name}</h2>
                  <p className="muted small">
                    {asOf === undefined ? "No data" : now - asOf > 120_000 ? `As of last use, ${when(asOf)}` : `Checked ${when(asOf)}`}
                  </p>
                </div>
                {data.failed.includes(tool.name) && (
                  <p className="muted">Couldn't read limits. Check that {tool.name} is installed and signed in, then press Refresh.</p>
                )}
                {limits.map((l) => {
                  const f = forecast(l, now);
                  return (
                    <div className="limit" key={l.name}>
                      <div className="limit-head">
                        <span>{l.name}</span>
                        <strong>{Math.round(f.used)}% used</strong>
                      </div>
                      <div className={`meter ${f.level}`} role="meter" aria-label={`${tool.name} ${l.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(f.used)}>
                        <div style={{ width: `${Math.min(100, f.used)}%` }} />
                      </div>
                      <p className="small"><span className={`status ${f.level}`}>{STATUS[f.level]}</span> {f.text}</p>
                      {l.resetsAt !== null && l.resetsAt > now && <p className="muted small">Resets in {span(l.resetsAt - now)} · {when(l.resetsAt)}</p>}
                      {l.days && <Days days={l.days} />}
                    </div>
                  );
                })}
              </article>
            );
          })
        )}
      </section>

      <section className="card">
        <div>
          <h2>Used so far</h2>
          <p className="muted">Tokens and model calls logged on this computer. The week starts Monday.</p>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tool</th>
                {periods.map((p) => <th key={p.label} className="num">{p.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {[...shownTools(rows).map((t) => t.name), "All tools"].map((name) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  {periods.map((p) => {
                    const list = rows.filter((r) => r.day >= p.from && r.day <= day && (name === "All tools" || r.tool === name));
                    const tokens = sum(list, total);
                    return (
                      <td key={p.label} className="num" title={`${full(tokens)} tokens`}>
                        <div className="strong">{compact(tokens)}</div>
                        <div className="muted small">{full(sum(list, (r) => r.calls))} calls</div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          Limit percentages come from each provider. Providers set 5-hour and weekly limits, not daily or monthly ones. Per-day figures split the weekly percentage by the tokens logged each day. Forecasts and per-day figures are estimates.
        </p>
      </section>
    </>
  );
}
