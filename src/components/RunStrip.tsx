import { useMemo, useState } from 'react';
import type { CellStatus, RunCell, RunResult } from '../lib/gaps';

const STATUS_TEXT: Record<CellStatus, string> = {
  read: 'Read',
  reading: 'Reading',
  unread: 'Unread',
  missing: 'Wanted',
  print: 'Print copy only',
};

export function describeRun(run: RunResult): string {
  if (!run.cells.length) return 'No numbered issues to chart.';
  const first = run.cells[0].label;
  const last = run.cells[run.cells.length - 1].label;
  const read = run.cells.filter((c) => c.status === 'read').length;
  const print = run.printOnly.length ? `, ${run.printOnly.length} more in print` : '';
  return `Issues #${first} to #${last}: ${run.ownedInRun} of ${run.expectedCount} in Dropbox, ${read} read, ${run.missing.length} missing${print}.`;
}

/**
 * The run of a series as a strip of cells, one per issue number: ink for
 * read, outlined for owned but unread, highlighter yellow for in progress,
 * and an empty slot with a red mark for each wanted issue (blue when you own
 * that one in print).
 */
export function RunStrip({
  run,
  size = 'small',
  onSelect,
}: {
  run: RunResult;
  size?: 'small' | 'large';
  onSelect?: (cell: RunCell) => void;
}) {
  const cells = run.cells;
  const [hover, setHover] = useState<number | null>(null);
  const n = cells.length;
  const separate = n <= (size === 'large' ? 120 : 48);
  const gap = separate ? Math.min(0.18, 6 / Math.max(n, 1)) : 0;

  const segments = useMemo(() => {
    const out: Array<{ start: number; len: number; status: CellStatus }> = [];
    if (separate) {
      cells.forEach((c, i) => out.push({ start: i, len: 1, status: c.status }));
      return out;
    }
    for (let i = 0; i < n; i++) {
      const last = out[out.length - 1];
      if (last && last.status === cells[i].status && last.start + last.len === i) last.len++;
      else out.push({ start: i, len: 1, status: cells[i].status });
    }
    return out;
  }, [cells, n, separate]);

  if (!n) return null;

  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const i = Math.floor(((e.clientX - rect.left) / rect.width) * n);
    return Math.max(0, Math.min(n - 1, i));
  };

  const hovered = hover != null ? cells[hover] : null;
  return (
    <div className={`runstrip runstrip-${size}${onSelect ? ' is-interactive' : ''}`}>
      <svg
        viewBox={`0 0 ${n} 1`}
        preserveAspectRatio="none"
        role="img"
        aria-label={describeRun(run)}
        onPointerMove={size === 'large' ? (e) => setHover(pick(e)) : undefined}
        onPointerLeave={() => setHover(null)}
        onClick={onSelect ? (e) => onSelect(cells[pick(e as unknown as React.PointerEvent<SVGSVGElement>)]) : undefined}
      >
        {segments.map((s) => (
          <g key={s.start} className={`cell cell-${s.status}`}>
            <rect x={s.start + gap / 2} y={0} width={s.len - gap} height={1} />
            {s.status === 'missing' || s.status === 'print' ? <rect className="cell-mark" x={s.start + gap / 2} y={0.7} width={s.len - gap} height={0.3} /> : null}
          </g>
        ))}
        {hover != null ? <rect className="cell-hover" x={hover} y={0} width={1} height={1} /> : null}
      </svg>
      {size === 'large' ? (
        <div className="runstrip-caption" aria-hidden="true">
          {hovered ? (
            <span>
              <strong>#{hovered.label}</strong> {STATUS_TEXT[hovered.status]}
            </span>
          ) : (
            <span>
              #{cells[0].label}
              <span className="runstrip-dash">to</span>#{cells[n - 1].label}
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function RunLegend() {
  return (
    <ul className="run-legend" aria-label="Run strip key">
      <li>
        <span className="swatch cell-read" /> Read
      </li>
      <li>
        <span className="swatch cell-unread" /> Unread
      </li>
      <li>
        <span className="swatch cell-reading" /> Reading
      </li>
      <li>
        <span className="swatch cell-missing" /> Wanted
      </li>
      <li>
        <span className="swatch cell-print" /> Print copy only
      </li>
    </ul>
  );
}
