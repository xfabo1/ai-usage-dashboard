import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { compact, full, type Series } from "./data";

export interface ChartData {
  labels: string[]; // short x-axis labels
  longLabels: string[]; // tooltip and table labels
  series: Series[];
  values: number[][]; // values[period][series]
}

const TOP = 12;
const PLOT_H = 240;
const AXIS_H = 28;
const LEFT = 52;
const MIN_BAND = 8; // below this the plot scrolls sideways instead of squeezing columns

/** Follows an element's width; works across unmount/remount. */
function useWidth() {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect();
    if (!el) return;
    setWidth(el.clientWidth);
    observer.current = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.current.observe(el);
  }, []);
  return [width, ref] as const;
}

/** Stacked columns with hover, tap and keyboard tooltips. Remount it (key) when its data changes. */
export function StackedColumns({ labels, longLabels, series, values, unit }: ChartData & { unit: string }) {
  const [width, box] = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const [scroll, setScroll] = useState(0);
  const [tipLeft, setTipLeft] = useState(0);
  const tip = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const sums = values.map((row) => row.reduce((a, b) => a + b, 0));
  const ticks = niceTicks(Math.max(...sums, 1));
  const top = ticks.at(-1)!;
  const plotW = Math.max(width - LEFT, labels.length * MIN_BAND, 100);
  const svgW = LEFT + plotW;
  const band = plotW / labels.length;
  const barW = Math.min(24, band * 0.7);
  const y = (v: number) => TOP + PLOT_H - (v / top) * PLOT_H;
  const labelEvery = Math.ceil((labels.length * 64) / plotW);
  const last = labels.length - 1;
  const center = (i: number) => LEFT + (i + 0.5) * band;
  const scrolls = width > 0 && svgW > width + 1;

  // A scrolling plot starts at the newest period.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [svgW, width > 0]);

  const hidden = (i: number, left: number) => center(i) < left + LEFT || center(i) > left + width;
  const reveal = (i: number) => {
    const el = scroller.current;
    if (el && hidden(i, el.scrollLeft)) el.scrollLeft = center(i) - width / 2;
  };

  // Keep the tooltip beside the active column, inside the visible chart.
  useLayoutEffect(() => {
    if (active === null) return;
    const el = scroller.current;
    if (!tip.current) return;
    const w = tip.current.offsetWidth;
    const x = center(active) - (el?.scrollLeft ?? 0);
    const left = x + 16 + w <= width ? x + 16 : x - 16 - w;
    setTipLeft(Math.max(0, Math.min(left, width - w)));
  }, [active, band, width, scroll]);

  useEffect(() => setActive((a) => (a !== null && a > last ? null : a)), [last]);

  const shown = (i: number) => series.map((s, j) => ({ s, v: values[i]![j]! })).filter(({ v }) => v > 0).reverse();
  const describe = (i: number) => {
    const parts = shown(i);
    if (!parts.length) return `${longLabels[i]}: no usage`;
    return `${longLabels[i]}: ${parts.map(({ s, v }) => `${s.name} ${full(v)}`).join(", ")}${parts.length > 1 ? `, total ${full(sums[i]!)}` : ""} ${unit}`;
  };

  return (
    <div className="chart" ref={box}>
      <div className="chart-scroll" ref={scroller} onScroll={(e) => {
        const left = e.currentTarget.scrollLeft;
        setScroll(left);
        setActive((a) => (a !== null && hidden(a, left) ? null : a));
      }}>
        {width > 0 && (
          <svg
            width={svgW}
            height={TOP + PLOT_H + AXIS_H}
            tabIndex={0}
            role="group"
            aria-label={`Chart of ${unit}. Use the arrow keys to read each period.`}
            onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
            onFocus={(e) => {
              if (!e.currentTarget.matches(":focus-visible")) return; // taps pick their own column
              reveal(active ?? last);
              setActive((a) => a ?? last);
            }}
            onBlur={() => setActive(null)}
            onKeyDown={(e) => {
              const keys: Record<string, number | null> = { ArrowLeft: (active ?? 1) - 1, ArrowRight: (active ?? -1) + 1, Home: 0, End: last, Escape: null };
              if (!(e.key in keys)) return;
              e.preventDefault();
              const next = keys[e.key]!;
              const to = next === null ? null : Math.min(last, Math.max(0, next));
              if (to !== null) reveal(to);
              setActive(to);
            }}
          >
            {ticks.map((t) => (
              <g key={t} aria-hidden="true">
                <line x1={LEFT} x2={svgW} y1={y(t)} y2={y(t)} className={t === 0 ? "axis" : "grid"} />
                <text x={LEFT - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tick">{compact(t)}</text>
              </g>
            ))}
            {values.map((row, i) => {
              const x = LEFT + i * band + (band - barW) / 2;
              const first = row.findIndex((v) => v > 0);
              const lastSeg = row.findLastIndex((v) => v > 0);
              const labelled = i === active || (i % labelEvery === 0 && (active === null || Math.abs(i - active) * band >= 60));
              const atEnd = center(i) + 28 > svgW; // keep the rightmost label inside the chart
              let base = TOP + PLOT_H;
              return (
                <g key={i}>
                  {active === i && <rect x={LEFT + i * band} width={band} y={TOP} height={PLOT_H} className="hover-band" />}
                  <g opacity={active === null || active === i ? 1 : 0.4}>
                    {row.map((v, j) => {
                      const h = (v / top) * PLOT_H;
                      base -= h;
                      if (v <= 0) return null;
                      const gap = j > first && h > 3 ? 2 : 0; // surface gap between stacked segments
                      return <path key={j} d={column(x, base, barW, h - gap, j === lastSeg)} fill={series[j]!.color} />;
                    })}
                  </g>
                  {labelled && (
                    <text aria-hidden="true" x={atEnd ? LEFT + (i + 1) * band : center(i)} y={TOP + PLOT_H + 18} textAnchor={atEnd ? "end" : "middle"} className={i === active ? "tick active" : "tick"}>
                      {labels[i]}
                    </text>
                  )}
                  <rect
                    x={LEFT + i * band}
                    width={band}
                    y={TOP}
                    height={PLOT_H}
                    fill="transparent"
                    onPointerEnter={(e) => e.pointerType === "mouse" && setActive(i)}
                    onClick={() => setActive((a) => (a === i ? null : i))}
                  />
                </g>
              );
            })}
          </svg>
        )}
      </div>
      {active !== null && active <= last && (
        <div className="tooltip" ref={tip} style={{ left: tipLeft, top: 0, maxWidth: width }} aria-hidden="true">
          <div className="tooltip-title">{longLabels[active]}</div>
          {shown(active).map(({ s, v }) => (
            <div className="tooltip-row" key={s.key}>
              <span className="swatch" style={{ background: s.color }} />
              <span className="tooltip-name">{s.name}</span>
              <strong>{full(v)}</strong>
            </div>
          ))}
          {shown(active).length === 0 && <div className="muted">No usage</div>}
          {shown(active).length > 1 && (
            <div className="tooltip-row total">
              <span className="tooltip-name">Total</span>
              <strong>{full(sums[active]!)}</strong>
            </div>
          )}
        </div>
      )}
      {scrolls && (
        <svg className="y-axis" width={LEFT} height={TOP + PLOT_H + AXIS_H} aria-hidden="true">
          <rect width={LEFT} height={TOP + PLOT_H + AXIS_H} />
          {ticks.map((t) => <text key={t} x={LEFT - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tick">{compact(t)}</text>)}
        </svg>
      )}
      {scrolls && <p className="muted table-note">← Scroll sideways for earlier periods</p>}
      <div className="sr-only" aria-live="polite">{active !== null && active <= last ? describe(active) : ""}</div>
    </div>
  );
}

/** The chart's numbers as a table: newest first, empty periods hidden, with totals. */
export function PeriodTable({ longLabels, series, values, periodName, unit }: ChartData & { periodName: string; unit: string }) {
  const [overflows, setOverflows] = useState(false);
  const [width, measure] = useWidth();
  const wrap = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => setOverflows(!!wrap.current && wrap.current.scrollWidth > wrap.current.clientWidth + 1), [width, series.length]);

  const rows = values.map((v, i) => ({ label: longLabels[i]!, v, sum: v.reduce((a, b) => a + b, 0) })).filter((r) => r.sum > 0).reverse();
  const totals = series.map((_, j) => rows.reduce((a, r) => a + r.v[j]!, 0));
  return (
    <>
      {overflows && <p className="muted table-note" aria-hidden="true">Scroll sideways for more columns →</p>}
      <div
        className="table-wrap tall"
        role="region"
        aria-label={`${unit} per ${periodName.toLowerCase()}`}
        tabIndex={0}
        ref={(el) => { wrap.current = el; measure(el); }}
      >
        <table className="period">
          <thead>
            <tr>
              <th>{periodName}</th>
              {series.length > 1 && <th className="num">Total</th>}
              {series.map((s) => (
                <th key={s.key} className="num">
                  <span className="swatch" style={{ background: s.color }} />
                  {s.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                {series.length > 1 && <td className="num strong">{full(r.sum)}</td>}
                {r.v.map((v, j) => <td key={j} className={v ? "num" : "num zero"}>{full(v)}</td>)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              {series.length > 1 && <td className="num">{full(totals.reduce((a, b) => a + b, 0))}</td>}
              {totals.map((t, j) => <td key={j} className="num">{full(t)}</td>)}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="muted table-note">{periodName}s without usage are hidden.</p>
    </>
  );
}

/** A column segment: square at the bottom, 4px rounded top when it is the top of the stack. */
function column(x: number, y: number, w: number, h: number, roundTop: boolean) {
  const r = roundTop ? Math.min(4, w / 2, h) : 0;
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** 0 and 3–5 round, whole-number tick values (1, 2 or 5 × 10ⁿ steps) covering max. */
function niceTicks(max: number) {
  const raw = max / 4;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, ([1, 2, 5, 10].find((m) => m * magnitude >= raw) ?? 10) * magnitude);
  const ticks = [];
  for (let t = 0; t < max + step; t += step) ticks.push(t);
  return ticks;
}
