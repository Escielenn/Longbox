import type { RunCell } from '../lib/gaps';
import { noteKey, type Comic, type Series } from '../lib/library';
import { issueLabel, numberLabel } from '../lib/format';
import { openReader, routeHref } from '../router';
import { useStore } from '../store/store';
import { PrintStamp, Ribbon, StarInput, ratingText } from './Collection';
import { NotesMark, useIssueNoteCount } from './Annotations';
import { Cover, CvImage } from './Cover';
import { Icon } from './Icon';
import { openAddToList, openComicEditor, openIssueSheet, openMoveToSeries, openPrintCopies } from './IssueSheet';
import { archiveComics } from './archive';
import { Menu } from './Menu';
import { canSaveToFile, saveDetailsWithToasts } from './saveToFiles';
import { toast } from './Toast';

export function dropboxWebUrl(path: string): string {
  const folder = path.slice(0, path.lastIndexOf('/')) || '/';
  return `https://www.dropbox.com/home${folder.split('/').map(encodeURIComponent).join('/')}?preview=${encodeURIComponent(path.split('/').pop() ?? '')}`;
}

export function statusText(comic: Comic): string {
  if (comic.status === 'read') return comic.reading?.read ? 'Read' : 'Read elsewhere';
  if (comic.status === 'reading' && comic.reading) return `Reading · p. ${comic.reading.page + 1}/${comic.reading.pages}`;
  return 'Unread';
}

export function IssueTile({ comic, showSeries = false, priority = 0 }: { comic: Comic; showSeries?: boolean; priority?: number }) {
  const markRead = useStore((s) => s.markRead);
  const recordPage = useStore((s) => s.recordPage);
  const setIssueNotes = useStore((s) => s.setIssueNotes);
  const series = useStore((s) => s.library.seriesByKey.get(comic.seriesKey));
  const label = issueLabel(comic);
  const noteCount = useIssueNoteCount(comic.noteKey);
  const pct = Math.round(comic.progress * 100);
  const details = () => openIssueSheet({ kind: 'comic', id: comic.id });

  const upToHere = () => {
    if (!series) return;
    const idx = series.comics.findIndex((c) => c.id === comic.id);
    const ids = series.comics.slice(0, idx + 1).filter((c) => c.status !== 'read').map((c) => c.id);
    markRead(ids, true);
    toast(ids.length ? `Marked ${ids.length} ${ids.length === 1 ? 'issue' : 'issues'} read` : 'Those were already read');
  };

  return (
    <article className={`issue status-${comic.status}`}>
      <button type="button" className="issue-open" onClick={() => openReader(comic.id)} aria-label={`${comic.status === 'reading' ? 'Continue' : 'Read'} ${comic.seriesName} ${label}`}>
        <span className="issue-mat">
          <Cover file={comic.file} title={comic.seriesName} number={label} priority={priority} fallback={comic.cvCover} prefer={comic.preferCvCover} />
          <Ribbon count={comic.bookmarks.length} />
          {comic.status === 'reading' ? (
            <span className="issue-progress" title={`${pct}% read`}>
              <span style={{ width: `${pct}%` }} />
            </span>
          ) : null}
        </span>
      </button>
      <div className="issue-caption">
        <div className="issue-text">
          {showSeries ? (
            <a className="issue-series" href={routeHref({ name: 'seriesDetail', key: comic.seriesKey })}>
              {comic.seriesName}
            </a>
          ) : null}
          <button type="button" className="issue-num" onClick={details} aria-label={`${label}: rating, print copy and bookmarks`}>
            {label}
          </button>
          {comic.title ? <span className="issue-title">{comic.title}</span> : null}
          <span className={`issue-status is-${comic.status}`}>{statusText(comic)}</span>
          <span className={`issue-marks${comic.rating || comic.print || noteCount ? ' has-marks' : ''}`}>
            <StarInput
              small
              value={comic.rating}
              label={`Rate ${comic.label}`}
              onChange={(v) => {
                setIssueNotes([{ key: comic.noteKey, fileId: comic.id, current: comic.note }], { rating: v });
                toast(v ? `${label}: ${ratingText(v)}` : `${label}: rating cleared`);
              }}
            />
            {comic.print ? <PrintStamp /> : null}
            <NotesMark count={noteCount} />
          </span>
        </div>
        <Menu
          label={`Options for ${comic.label}`}
          items={[
            { label: noteCount ? 'Rating, bookmarks and notes' : 'Rating and bookmarks', icon: 'star', onSelect: details },
            comic.status === 'read'
              ? { label: 'Mark as unread', icon: 'eye', onSelect: () => markRead([comic.id], false) }
              : { label: 'Mark as read', icon: 'check', onSelect: () => markRead([comic.id], true) },
            {
              label: comic.print ? 'I don’t own the print copy' : 'I own the print copy',
              icon: 'print',
              onSelect: () => {
                setIssueNotes([{ key: comic.noteKey, fileId: comic.id, current: comic.note }], { print: !comic.print });
                toast(comic.print ? `${label}: print copy removed` : `${label}: print copy noted`);
              },
            },
            comic.status !== 'unread' && {
              label: 'Read from the start',
              icon: 'play',
              onSelect: () => {
                recordPage(comic.id, 0, comic.reading?.pages ?? comic.pages ?? 0);
                openReader(comic.id);
              },
            },
            !!series && series.comics.length > 1 && { label: 'Mark read up to here', icon: 'check', onSelect: upToHere },
            { label: 'Add to a reading list', icon: 'list', onSelect: () => openAddToList([comic], comic.label) },
            { label: 'Edit details', icon: 'edit', onSelect: () => openComicEditor(comic.id) },
            canSaveToFile(comic) && { label: 'Save details into the file', icon: 'download', onSelect: () => void saveDetailsWithToasts([comic]) },
            { label: 'Move to another series', icon: 'move', onSelect: () => openMoveToSeries([comic.id]) },
            !series?.override?.archived &&
              (comic.archived
                ? { label: 'Restore from the archive', icon: 'archive', onSelect: () => archiveComics([comic], false) }
                : { label: 'Archive issue', icon: 'archive', onSelect: () => archiveComics([comic]) }),
            {
              label: 'Show in Dropbox',
              icon: 'external',
              onSelect: () => window.open(dropboxWebUrl(comic.file.path), '_blank', 'noopener'),
            },
          ]}
        />
      </div>
    </article>
  );
}

/**
 * A slot in the issue grid for an issue that isn't in Dropbox. A single slot
 * opens the issue card (rate it, note a print copy); a run of three or more
 * plain wants collapses into one wide slot.
 */
export function GapTile({ series, cells }: { series: Series; cells: RunCell[] }) {
  const first = cells[0];
  const last = cells[cells.length - 1];
  if (cells.length > 1) {
    // The first and last covers ComicVine has in the range, side by side.
    const withCovers = cells.filter((c) => series.cvCovers?.[c.key]);
    const shown = withCovers.length > 1 ? [withCovers[0], withCovers[withCovers.length - 1]] : withCovers;
    return (
      <button
        type="button"
        className="issue is-missing is-range"
        onClick={() => openPrintCopies(series.key, `${first.label}-${last.label}`)}
        aria-label={`No. ${first.label}–${last.label}, ${cells.length} wanted: note print copies`}
      >
        <span className={`missing-slot${shown.length ? ' has-cover' : ''}`}>
          {shown.length ? (
            <span className="missing-covers" aria-hidden="true">
              {shown.map((c) => (
                <CvImage key={c.key} src={series.cvCovers![c.key]} />
              ))}
            </span>
          ) : null}
          <span className="missing-num">
            No. {first.label}–{last.label}
          </span>{' '}
          <span className="missing-label">{cells.length} wanted</span>
        </span>
      </button>
    );
  }
  return <GapSlot series={series} cell={first} />;
}

/** One missing issue: rate it, note a print copy, or open its card. */
function GapSlot({ series, cell: first }: { series: Series; cell: RunCell }) {
  const setIssueNotes = useStore((s) => s.setIssueNotes);
  const note = series.notes.get(first.key);
  const noteCount = useIssueNoteCount(noteKey(series.key, first.key));
  const print = first.status === 'print';
  const cover = series.cvCovers?.[first.key];
  return (
    <div className={`issue is-missing${print ? ' is-print' : ''}`}>
      <button
        type="button"
        className={`missing-slot${cover ? ' has-cover' : ''}`}
        onClick={() => openIssueSheet({ kind: 'gap', seriesKey: series.key, cellKey: first.key, label: first.label })}
        aria-label={`${numberLabel(first.label)} ${print ? 'print copy only' : 'wanted'}: rate it or note a print copy`}
      >
        {cover ? <CvImage src={cover} /> : null}
        <span className="missing-num">{first.label}</span>{' '}
        <span className="missing-label">{print ? 'Print copy only' : 'Wanted'}</span>
      </button>
      <div className="issue-caption">
        <div className="issue-text">
          <span className="issue-num">{numberLabel(first.label)}</span>
          <span className={`issue-status${note?.read ? ' is-read' : ''}`}>{note?.read ? 'Read in print' : print ? 'Unread' : 'Not on hand'}</span>
          <span className={`issue-marks${note?.rating || print || noteCount ? ' has-marks' : ''}`}>
            <StarInput
              small
              value={note?.rating ?? null}
              label={`Rate ${numberLabel(first.label)}`}
              onChange={(v) => {
                setIssueNotes([{ key: noteKey(series.key, first.key), current: note ?? null }], { rating: v });
                toast(v ? `${numberLabel(first.label)}: ${ratingText(v)}` : `${numberLabel(first.label)}: rating cleared`);
              }}
            />
            {print ? <PrintStamp /> : null}
            <NotesMark count={noteCount} />
          </span>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label={`Options for ${numberLabel(first.label)}`}
          onClick={() => openIssueSheet({ kind: 'gap', seriesKey: series.key, cellKey: first.key, label: first.label })}
        >
          <Icon name="more" size={20} strokeWidth={3} />
        </button>
      </div>
    </div>
  );
}
