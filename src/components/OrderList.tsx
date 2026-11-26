/**
 * A reading order: a storyline's or a reading list's issues, yours and the
 * ones you don't have, numbered. While you change the order, each row moves
 * by dragging its handle, by the arrow keys on the handle, or by its up and
 * down buttons; in a reading list a row can also come out.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { coverDate, issueLabel } from '../lib/format';
import { issueKey } from '../lib/gaps';
import { entryKey, gapLabel, type Comic, type StorylineEntry, type StorylineGap } from '../lib/library';
import { normalizeIssueNumber } from '../lib/parseFilename';
import { openReader, routeHref, type ReaderContext } from '../router';
import { useStore } from '../store/store';
import { CvImage, Cover } from './Cover';
import { Icon } from './Icon';
import { openIssueSheet } from './IssueSheet';
import { statusText } from './IssueTile';

function gapDate(g: StorylineGap): string | null {
  if (!g.coverDate) return null;
  const [y, m] = g.coverDate.split('-').map((x) => parseInt(x, 10));
  return coverDate({ year: Number.isFinite(y) ? y : null, month: Number.isFinite(m) ? m : null });
}

export function entryLabel(e: StorylineEntry): string {
  return e.kind === 'comic' ? e.comic.label : gapLabel(e);
}

interface EditProps {
  index: number;
  total: number;
  label: string;
  onMove: (to: number) => void;
  onRemove?: () => void;
  onDragStart: (e: ReactPointerEvent<HTMLButtonElement>) => void;
}

function EditControls({ index, total, label, onMove, onRemove, onDragStart }: EditProps) {
  // Up at the top and down at the bottom do nothing, but stay where focus can be:
  // a button that turned disabled under the keyboard would drop it.
  const first = index === 0;
  const last = index === total - 1;
  return (
    <span className="order-edit">
      <button
        type="button"
        data-part="handle"
        className="icon-button order-handle"
        aria-label={`Move ${label}: drag, or use the arrow keys`}
        aria-keyshortcuts="ArrowUp ArrowDown"
        onPointerDown={onDragStart}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' && index > 0) {
            e.preventDefault();
            onMove(index - 1);
          } else if (e.key === 'ArrowDown' && index < total - 1) {
            e.preventDefault();
            onMove(index + 1);
          }
        }}
      >
        <Icon name="grip" size={20} />
      </button>
      <button type="button" className="icon-button" aria-label={`Move ${label} up`} aria-disabled={first} onClick={() => !first && onMove(index - 1)}>
        <Icon name="up" size={18} />
      </button>
      <button type="button" className="icon-button" aria-label={`Move ${label} down`} aria-disabled={last} onClick={() => !last && onMove(index + 1)}>
        <Icon name="down" size={18} />
      </button>
      {onRemove ? (
        <button type="button" data-part="remove" className="icon-button" aria-label={`Take ${label} out of the list`} onClick={onRemove}>
          <Icon name="close" size={18} />
        </button>
      ) : null}
    </span>
  );
}

/** How a row sits while one is being dragged. */
interface RowLook {
  key: string;
  moving: boolean;
  y: number;
}

const rowStyle = (look: RowLook) => (look.y ? { transform: `translateY(${look.y}px)` } : undefined);

function ComicRow({ n, comic, context, edit, look }: { n: number; comic: Comic; context?: ReaderContext; edit?: EditProps; look: RowLook }) {
  const verb = comic.status === 'reading' ? 'Continue' : comic.status === 'read' ? 'Read again' : 'Read';
  return (
    <li className={`order-row status-${comic.status}${look.moving ? ' is-moving' : ''}`} style={rowStyle(look)} data-key={look.key}>
      <span className="order-num" aria-hidden="true">
        {n}
      </span>
      <button type="button" className="order-cover" onClick={() => openReader(comic.id, undefined, context)} aria-label={`${verb} ${comic.label}`}>
        <Cover file={comic.file} title={comic.seriesName} number={issueLabel(comic)} fallback={comic.cvCover} prefer={comic.preferCvCover} />
      </button>
      <span className="order-body">
        <a className="order-title" href={routeHref({ name: 'seriesDetail', key: comic.seriesKey })}>
          {comic.seriesName} <span className="order-num-label">{issueLabel(comic)}</span>
        </a>
        {comic.title ? <span className="order-story">{comic.title}</span> : null}
        <span className="order-meta">{[coverDate(comic), statusText(comic)].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="order-actions">
        {edit ? (
          <EditControls {...edit} />
        ) : (
          <>
            <button type="button" className="button button-small" onClick={() => openReader(comic.id, undefined, context)}>
              {verb}
            </button>
            <button type="button" className="icon-button" aria-label={`Details for ${comic.label}`} onClick={() => openIssueSheet({ kind: 'comic', id: comic.id })}>
              <Icon name="more" size={20} strokeWidth={3} />
            </button>
          </>
        )}
      </span>
    </li>
  );
}

function GapRow({ n, gap, edit, look }: { n: number; gap: StorylineGap; edit?: EditProps; look: RowLook }) {
  const series = useStore((s) => (gap.seriesKey ? s.library.seriesByKey.get(gap.seriesKey) : undefined));
  const num = gap.number ? normalizeIssueNumber(gap.number) : null;
  const cellKey = gap.number ? (num ? issueKey(num.number, num.value) : gap.number.toUpperCase()) : null;
  const note = series && cellKey ? series.notes.get(cellKey) : undefined;
  const label = gapLabel(gap);
  return (
    <li className={`order-row is-missing${note?.print ? ' is-print' : ''}${look.moving ? ' is-moving' : ''}`} style={rowStyle(look)} data-key={look.key}>
      <span className="order-num" aria-hidden="true">
        {n}
      </span>
      <span className={`order-cover order-cover-missing${gap.image ? ' has-cover' : ''}`} aria-hidden="true">
        {gap.image ? <CvImage src={gap.image} className="order-cv-cover" /> : null}
        <span>{gap.number ?? '?'}</span>
      </span>
      <span className="order-body">
        {series ? (
          <a className="order-title" href={routeHref({ name: 'seriesDetail', key: series.key })}>
            {label}
          </a>
        ) : (
          <span className="order-title">{label}</span>
        )}
        {gap.title ? <span className="order-story">{gap.title}</span> : null}
        <span className="order-meta">
          {gapDate(gap) ? `${gapDate(gap)} · ` : ''}
          <span className={note?.print ? '' : 'is-wanted'}>{note?.print ? 'Print copy only' : 'Not in your Dropbox'}</span>
          {note?.read ? ' · Read' : ''}
        </span>
      </span>
      <span className="order-actions">
        {edit ? (
          <EditControls {...edit} />
        ) : series && cellKey ? (
          <button
            type="button"
            className="icon-button"
            aria-label={`Options for ${label}`}
            onClick={() => openIssueSheet({ kind: 'gap', seriesKey: series.key, cellKey, label: num?.number ?? gap.number ?? '' })}
          >
            <Icon name="more" size={20} strokeWidth={3} />
          </button>
        ) : null}
      </span>
    </li>
  );
}

interface Drag {
  key: string;
  from: number;
  over: number;
  dy: number;
  height: number;
  /** Row middles, in page coordinates, when the drag began. */
  mids: number[];
  startY: number;
}

export function OrderList({
  entries,
  context,
  editing = false,
  onMove,
  onRemove,
}: {
  entries: StorylineEntry[];
  /** The storyline or list being read, for "Next in" in the reader. */
  context?: ReaderContext;
  editing?: boolean;
  onMove?: (key: string, to: number) => void;
  onRemove?: (key: string) => void;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [said, setSaid] = useState('');
  // Where focus goes once a row taken out has gone: the next row's ×, or the one before.
  const focusAfter = useRef<string | null>(null);
  useEffect(() => {
    const key = focusAfter.current;
    if (!key || !listRef.current) return;
    focusAfter.current = null;
    const row = [...listRef.current.querySelectorAll<HTMLElement>('[data-key]')].find((r) => r.dataset.key === key);
    (row?.querySelector<HTMLElement>('[data-part="remove"]') ?? row?.querySelector<HTMLElement>('[data-part="handle"]'))?.focus();
  });

  const remove = (key: string, i: number) => {
    const near = entries[i + 1] ?? entries[i - 1];
    focusAfter.current = near ? entryKey(near) : null;
    onRemove?.(key);
  };

  const move = (key: string, label: string, to: number) => {
    onMove?.(key, to);
    setSaid(`${label} moved to ${to + 1} of ${entries.length}`);
  };

  const startDrag = (key: string, from: number, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!onMove || e.button !== 0 || !listRef.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rows = [...listRef.current.children] as HTMLElement[];
    const mids = rows.map((r) => {
      const b = r.getBoundingClientRect();
      return b.top + window.scrollY + b.height / 2;
    });
    setDrag({ key, from, over: from, dy: 0, height: rows[from]?.getBoundingClientRect().height ?? 0, mids, startY: e.clientY + window.scrollY });
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLOListElement>) => {
    if (!drag) return;
    // Near the top or bottom of the window, scroll on so a row can go anywhere.
    if (e.clientY < 70) window.scrollBy(0, -12);
    else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 12);
    const y = e.clientY + window.scrollY;
    const dy = y - drag.startY;
    const middle = drag.mids[drag.from] + dy;
    const over = drag.mids.filter((m, i) => i !== drag.from && m < middle).length;
    setDrag({ ...drag, dy, over });
  };

  const endDrag = () => {
    if (!drag) return;
    const entry = entries[drag.from];
    if (drag.over !== drag.from && entry) move(drag.key, entryLabel(entry), drag.over);
    setDrag(null);
  };

  const shift = (i: number): number => {
    if (!drag) return 0;
    if (i === drag.from) return drag.dy;
    if (drag.from < drag.over && i > drag.from && i <= drag.over) return -drag.height;
    if (drag.over < drag.from && i >= drag.over && i < drag.from) return drag.height;
    return 0;
  };

  return (
    <>
      <ol
        ref={listRef}
        className={`storyline-order${editing ? ' is-editing' : ''}${drag ? ' is-dragging' : ''}`}
        onPointerMove={drag ? onPointerMove : undefined}
        onPointerUp={drag ? endDrag : undefined}
        onPointerCancel={drag ? () => setDrag(null) : undefined}
      >
        {entries.map((e, i) => {
          const key = entryKey(e);
          const label = entryLabel(e);
          const edit: EditProps | undefined =
            editing && onMove
              ? {
                  index: i,
                  total: entries.length,
                  label,
                  onMove: (to) => move(key, label, to),
                  onRemove: onRemove ? () => remove(key, i) : undefined,
                  onDragStart: (ev) => startDrag(key, i, ev),
                }
              : undefined;
          const look = { key, moving: drag?.key === key, y: shift(i) };
          return e.kind === 'comic' ? (
            <ComicRow key={key} n={i + 1} comic={e.comic} context={context} edit={edit} look={look} />
          ) : (
            <GapRow key={key} n={i + 1} gap={e} edit={edit} look={look} />
          );
        })}
      </ol>
      <span className="visually-hidden" role="status" aria-live="polite">
        {said}
      </span>
    </>
  );
}
