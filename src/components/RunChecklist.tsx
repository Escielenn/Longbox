import { useRef, useState } from 'react';
import type { CellStatus, RunCell } from '../lib/gaps';
import { numberLabel, plural } from '../lib/format';
import type { Series } from '../lib/library';
import { Icon } from './Icon';
import { openIssueSheet } from './IssueSheet';

const STATUS_WORDS: Record<CellStatus, string> = {
  read: 'read',
  reading: 'reading',
  unread: 'unread',
  missing: 'wanted',
  print: 'print copy only',
};

const COLLAPSE_OVER = 600;

/**
 * The run as a collector's checklist: one box per issue number. Filled for
 * read, outlined for unread, highlighted while reading, dashed red when
 * wanted, with a blue tick for every issue you own in print. Each box opens
 * that issue's card.
 */
export function RunChecklist({ series }: { series: Series }) {
  const cells = series.run.cells;
  const [expanded, setExpanded] = useState(cells.length <= COLLAPSE_OVER);
  const [focus, setFocus] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  if (!cells.length) return null;

  const density = cells.length <= 60 ? 'is-roomy' : cells.length <= 240 ? 'is-compact' : 'is-dense';
  const comicFor = (cell: RunCell) => series.comics.find((c) => c.noteKey === `${series.key}#${cell.key}`);
  const open = (cell: RunCell) => {
    const comic = comicFor(cell);
    if (comic) openIssueSheet({ kind: 'comic', id: comic.id });
    else openIssueSheet({ kind: 'gap', seriesKey: series.key, cellKey: cell.key, label: cell.label });
  };
  const move = (to: number) => {
    const i = Math.max(0, Math.min(cells.length - 1, to));
    setFocus(i);
    grid.current?.querySelector<HTMLButtonElement>(`[data-i="${i}"]`)?.focus();
  };

  if (!expanded) {
    return (
      <div className="checklist-collapsed">
        <p className="muted">
          {plural(cells.length, 'issue')} in this run. The checklist is long, so it’s folded away.
        </p>
        <button type="button" className="button" onClick={() => setExpanded(true)}>
          Show the checklist
        </button>
      </div>
    );
  }

  return (
    <div
      ref={grid}
      className={`checklist ${density}`}
      role="group"
      aria-label={`Checklist for ${series.name}: ${plural(cells.length, 'issue')}`}
      onKeyDown={(e) => {
        const cols = Math.max(1, Math.round((grid.current?.clientWidth ?? 600) / ((grid.current?.querySelector('button')?.clientWidth ?? 50) + 8)));
        if (e.key === 'ArrowRight') move(focus + 1);
        else if (e.key === 'ArrowLeft') move(focus - 1);
        else if (e.key === 'ArrowDown') move(focus + cols);
        else if (e.key === 'ArrowUp') move(focus - cols);
        else if (e.key === 'Home') move(0);
        else if (e.key === 'End') move(cells.length - 1);
        else return;
        e.preventDefault();
      }}
    >
      {cells.map((cell, i) => {
        const comic = cell.status === 'missing' || cell.status === 'print' ? undefined : comicFor(cell);
        const print = cell.status === 'print' || !!comic?.print;
        return (
          <button
            key={cell.key}
            type="button"
            data-i={i}
            tabIndex={i === focus ? 0 : -1}
            className={`check-box is-${cell.status}${print ? ' has-print' : ''}`}
            aria-label={`${numberLabel(cell.label)}, ${STATUS_WORDS[cell.status]}${print && cell.status !== 'print' ? ', print copy' : ''}`}
            onFocus={() => setFocus(i)}
            onClick={() => open(cell)}
          >
            <span className="check-num">{cell.label}</span>
            {print ? (
              <span className="check-tick" aria-hidden="true">
                <Icon name="tick" size={22} strokeWidth={3.2} />
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function ChecklistLegend() {
  return (
    <ul className="run-legend" aria-label="Checklist key">
      <li>
        <span className="swatch is-read" /> Read
      </li>
      <li>
        <span className="swatch is-unread" /> Unread
      </li>
      <li>
        <span className="swatch is-reading" /> Reading
      </li>
      <li>
        <span className="swatch is-missing" /> Wanted
      </li>
      <li>
        <span className="swatch-tick" aria-hidden="true">
          <Icon name="tick" size={16} strokeWidth={3.2} />
        </span>{' '}
        Print copy
      </li>
    </ul>
  );
}
