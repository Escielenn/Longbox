/**
 * A column chart of one series (issues by month, pages by day), drawn in
 * HTML so it fits any width and its text stays sharp. Thin ink columns with
 * rounded tops grow from one baseline; the tallest column and the latest one
 * carry their values, a tooltip gives the rest on hover or tap, and a table of
 * every value stands in for the chart on request (the way to read it from the
 * keyboard or a screen reader).
 */
import { useId, useRef, useState } from 'react';

export interface BarPoint {
  key: string;
  value: number;
  /** Under the column, when there's room for one. */
  axis?: string;
  /** A second line under it (the year, under January). */
  axis2?: string;
  /** What the column is, in full: "October 2026". */
  label: string;
  /** The tooltip's lines under the value. */
  detail?: string;
}

/** Clean steps for the value axis: 0 to a round number at or above the largest, about four steps. */
export function valueTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow);
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let t = 0; t <= top + step / 2; t += step) ticks.push(Math.round(t));
  return ticks;
}

function compact(n: number): string {
  return n >= 1000 ? `${Math.round(n / 100) / 10}K` : String(n);
}

export function BarChart({
  title,
  points,
  unit,
  summary,
  table,
  className = '',
}: {
  title: string;
  points: BarPoint[];
  /** "issue" / "issues", for the tooltip and the table. */
  unit: [string, string];
  /** What the chart shows, said in words (its accessible name). */
  summary: string;
  /** Column headings for the table view: what each column is, and the value. */
  table: [string, string];
  className?: string;
}) {
  const [tip, setTip] = useState<{ i: number; left: number; bottom: number } | null>(null);
  const [asTable, setAsTable] = useState(false);
  const figure = useRef<HTMLElement>(null);
  const headingId = useId();

  const max = Math.max(0, ...points.map((p) => p.value));
  const ticks = valueTicks(max);
  const top = ticks[ticks.length - 1];
  const peak = max > 0 ? points.findLastIndex((p) => p.value === max) : -1;
  const last = points.length - 1;
  const word = (n: number) => (n === 1 ? unit[0] : unit[1]);

  // The tooltip sits over the column, kept inside the chart.
  const show = (i: number, slot: HTMLElement) => {
    const f = figure.current?.getBoundingClientRect();
    if (!f) return;
    const s = slot.getBoundingClientRect();
    const left = Math.min(Math.max(s.left - f.left + s.width / 2, 72), f.width - 72);
    setTip({ i, left, bottom: f.bottom - s.bottom + (points[i].value / top) * s.height + 10 });
  };
  const tipped = tip && points[tip.i] ? points[tip.i] : null;

  return (
    <figure ref={figure} className={`bar-chart ${className}`} aria-labelledby={headingId}>
      <div className="section-head">
        <h2 id={headingId}>{title}</h2>
        <button type="button" className="text-button" onClick={() => setAsTable((t) => !t)}>
          {asTable ? 'Show as chart' : 'Show as table'}
        </button>
      </div>
      {asTable ? (
        <div className="bar-chart-table">
          <table>
            <caption className="visually-hidden">{title}</caption>
            <thead>
              <tr>
                <th scope="col">{table[0]}</th>
                <th scope="col">{table[1]}</th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.key}>
                  <th scope="row">{p.label}</th>
                  <td>
                    {p.value.toLocaleString()}
                    {p.detail ? <span className="muted"> · {p.detail}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="bar-chart-plot" role="img" aria-label={summary} onPointerLeave={() => setTip(null)}>
            <div className="bar-chart-grid" aria-hidden="true">
              {ticks.map((t) => (
                <div key={t} className={`bar-chart-tick${t === 0 ? ' is-base' : ''}`} style={{ bottom: `${(t / top) * 100}%` }}>
                  <span>{compact(t)}</span>
                </div>
              ))}
            </div>
            <div className="bar-chart-bars" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}>
              {points.map((p, i) => (
                <div
                  key={p.key}
                  className={`bar-chart-slot${tip?.i === i ? ' is-hover' : ''}`}
                  onPointerEnter={(e) => show(i, e.currentTarget)}
                  onPointerDown={(e) => show(i, e.currentTarget)}
                >
                  {p.value > 0 ? (
                    <div className="bar-chart-bar" style={{ height: `${(p.value / top) * 100}%` }}>
                      {i === peak || (i === last && p.value > 0) ? <span className="bar-chart-value">{compact(p.value)}</span> : null}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
          <div className="bar-chart-axis" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}>
            {points.map((p, i) => (
              <span key={p.key} className={`bar-chart-axis-label${i === last ? ' is-last' : ''}${i === 0 ? ' is-first' : ''}`}>
                {p.axis ? (
                  <>
                    {p.axis}
                    {p.axis2 ? <span className="bar-chart-axis-2">{p.axis2}</span> : null}
                  </>
                ) : null}
              </span>
            ))}
          </div>
          {tip && tipped ? (
            <div className="bar-chart-tip" style={{ left: tip.left, bottom: tip.bottom }} aria-hidden="true">
              <strong>
                {tipped.value.toLocaleString()} {word(tipped.value)}
              </strong>
              <span>{tipped.label}</span>
              {tipped.detail ? <span>{tipped.detail}</span> : null}
            </div>
          ) : null}
        </>
      )}
    </figure>
  );
}
