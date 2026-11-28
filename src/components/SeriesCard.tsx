import { useState } from 'react';
import type { Series } from '../lib/library';
import { issueLabel, seriesSummary } from '../lib/format';
import { routeHref } from '../router';
import { NotesMark, useSeriesNoteCount } from './Annotations';
import { Cover } from './Cover';
import { RunStrip } from './RunStrip';

const SERIES_TYPE = 'application/x-longbox-series';
/** The series being dragged (drag events can't read their data until the drop). */
let dragging: string | null = null;

/**
 * A series on the shelf. With `onDropSeries`, cards can be dragged onto one
 * another: dropping one series on another files its issues there.
 */
export function SeriesCard({
  series,
  onDropSeries,
  level = 3,
  anchor,
  selecting = false,
  selected = false,
  onToggle,
}: {
  series: Series;
  onDropSeries?: (fromKey: string, onto: Series) => void;
  /** Heading level of the card's title: 2 when the cards sit straight under the page heading. */
  level?: 2 | 3;
  /** An id for a jump to land on (the first series under a letter). */
  anchor?: string;
  /** Picking several series: a click picks the card instead of opening it. */
  selecting?: boolean;
  selected?: boolean;
  onToggle?: (series: Series) => void;
}) {
  const Title = level === 2 ? 'h2' : 'h3';
  const missing = series.run.missing.length;
  const noteCount = useSeriesNoteCount(series.key);
  const [over, setOver] = useState(false);

  const dnd = onDropSeries && !selecting
    ? {
        draggable: true,
        onDragStart: (e: React.DragEvent) => {
          dragging = series.key;
          e.dataTransfer.setData(SERIES_TYPE, series.key);
          e.dataTransfer.setData('text/plain', series.name);
          e.dataTransfer.effectAllowed = 'move';
          document.body.classList.add('is-dragging-series');
        },
        onDragEnd: () => {
          dragging = null;
          document.body.classList.remove('is-dragging-series');
        },
        onDragOver: (e: React.DragEvent) => {
          if (!e.dataTransfer.types.includes(SERIES_TYPE) || dragging === series.key) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (!over) setOver(true);
        },
        onDragLeave: (e: React.DragEvent) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        },
        onDrop: (e: React.DragEvent) => {
          setOver(false);
          const from = e.dataTransfer.getData(SERIES_TYPE);
          if (!from || from === series.key) return;
          e.preventDefault();
          onDropSeries(from, series);
        },
      }
    : {};

  const pick = selecting
    ? {
        role: 'checkbox',
        'aria-checked': selected,
        'aria-label': `${series.name}${series.volumeLabel ? ` (${series.volumeLabel})` : ''}`,
        tabIndex: 0,
        onClick: (e: React.MouseEvent) => {
          e.preventDefault();
          onToggle?.(series);
        },
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key !== ' ' && e.key !== 'Enter') return;
          e.preventDefault();
          onToggle?.(series);
        },
      }
    : { href: routeHref({ name: 'seriesDetail', key: series.key }) };

  return (
    <a
      id={anchor}
      className={`series-card${over ? ' is-drop-target' : ''}${selecting ? ' is-selecting' : ''}${selected ? ' is-selected' : ''}`}
      {...pick}
      {...dnd}
    >
      {selecting ? <span className="select-mark" aria-hidden="true" /> : null}
      <Cover file={series.cover.file} title={series.name} number={issueLabel(series.cover)} fallback={series.cover.cvCover} prefer={series.cover.preferCvCover} />
      <div className="series-card-body">
        <Title className="series-card-title">{series.name}</Title>
        <p className="series-card-meta">
          {series.volumeLabel ? <span>{series.volumeLabel}</span> : null}
          {series.publisher ? <span>{series.publisher}</span> : null}
          {series.format === 'collected' ? <span>Collected</span> : null}
          {series.format === 'annual' ? <span>Annuals</span> : null}
        </p>
        <RunStrip run={series.run} />
        <p className="series-card-stat">
          <span>{seriesSummary(series)}</span>
          {missing > 0 ? <span className="stat-missing">{missing.toLocaleString()} missing</span> : null}
          {series.run.complete && series.run.expectedCount > 1 ? <span className="stat-complete">Complete</span> : null}
          <NotesMark count={noteCount} />
        </p>
      </div>
      {over ? <span className="drop-label">Move issues here</span> : null}
    </a>
  );
}
