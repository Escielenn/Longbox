import { useMemo, useRef, useState } from 'react';
import { archiveSeries } from '../components/archive';
import { Icon } from '../components/Icon';
import { openDuplicates, openNameCleanup, openPublishers } from '../components/IssueSheet';
import { LetterRail } from '../components/LetterRail';
import { Menu } from '../components/Menu';
import { Modal } from '../components/Modal';
import { PinnedBar, usePinned } from '../components/PinnedBar';
import { MergeSelected } from '../components/MergeSelected';
import { moveComicsWithUndo } from '../components/moveComics';
import { SelectionBar, SelectToggle, useSelection } from '../components/Selection';
import { SeriesCard } from '../components/SeriesCard';
import { EmptyState, PageHeader } from '../components/Shell';
import { plural, seriesTitle } from '../lib/format';
import { firstOfEachLetter, initialLetter } from '../lib/letters';
import { naturalCompare } from '../lib/naturalSort';
import { sortableName, type Series } from '../lib/library';
import { navigate } from '../router';
import { useStore } from '../store/store';
import { useRemembered } from '../hooks/useRemembered';

type SortKey = 'name' | 'recent' | 'added' | 'complete' | 'missing';
type FilterKey = 'all' | 'reading' | 'unread' | 'gaps' | 'complete';

const SORTS: Record<SortKey, { label: string; fn: (a: Series, b: Series) => number }> = {
  name: { label: 'Title', fn: (a, b) => naturalCompare(sortableName(a.name), sortableName(b.name)) },
  recent: { label: 'Recently read', fn: (a, b) => b.lastActivity - a.lastActivity },
  added: { label: 'Date added (newest first)', fn: (a, b) => b.addedAt - a.addedAt },
  complete: {
    label: 'Closest to complete',
    fn: (a, b) => b.run.ownedInRun / Math.max(1, b.run.expectedCount) - a.run.ownedInRun / Math.max(1, a.run.expectedCount),
  },
  missing: { label: 'Most missing', fn: (a, b) => b.run.missing.length - a.run.missing.length },
};

/** Enough series that jumping by letter beats scrolling. */
const RAIL_FROM = 24;

const letterOf = (s: Series) => initialLetter(sortableName(s.name));
const anchorId = (letter: string) => `series-letter-${letter === '#' ? 'num' : letter}`;
const anchorFor = (letter: string) => document.getElementById(anchorId(letter));

const FILTERS: Record<FilterKey, { label: string; test: (s: Series) => boolean }> = {
  all: { label: 'All', test: () => true },
  reading: { label: 'Reading', test: (s) => (s.readCount > 0 || s.readingCount > 0) && s.readCount < s.comics.length },
  unread: { label: 'Not started', test: (s) => s.readCount === 0 && s.readingCount === 0 },
  gaps: { label: 'Has gaps', test: (s) => s.run.missing.length > 0 },
  complete: { label: 'Complete runs', test: (s) => s.run.complete && s.run.expectedCount > 1 },
};

export function SeriesListView() {
  const cvKey = useStore((s) => s.state.settings.comicvineKey);
  const unmatchedCount = useStore((s) => s.library.series.filter((x) => !x.cvId).length);
  const series = useStore((s) => s.library.series);
  const seriesByKey = useStore((s) => s.library.seriesByKey);
  const archivedCount = useStore((s) => s.library.archived.series.length + s.library.archived.comics.length);
  const [merge, setMerge] = useState<{ from: Series; into: Series } | null>(null);
  const [sort, setSort] = useRemembered<SortKey>('series.sort', 'name');
  const [filter, setFilter] = useRemembered<FilterKey>('series.filter', 'all');
  const [publisher, setPublisher] = useRemembered('series.publisher', '');
  const [q, setQ] = useRemembered('series.q', '');
  const selection = useSelection();
  const [merging, setMerging] = useState<string[] | null>(null);
  // Once the toolbar scrolls away, a thin copy of its main controls pins under the masthead.
  const toolbar = useRef<HTMLDivElement>(null);
  const pinned = usePinned(toolbar);

  const publishers = useMemo(() => [...new Set(series.map((s) => s.publisher).filter(Boolean) as string[])].sort(naturalCompare), [series]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return series
      .filter(FILTERS[filter].test)
      .filter((s) => !publisher || s.publisher === publisher)
      .filter((s) => !needle || s.name.toLowerCase().includes(needle))
      .sort((a, b) => SORTS[sort].fn(a, b) || naturalCompare(sortableName(a.name), sortableName(b.name)));
  }, [series, sort, filter, publisher, q]);

  // Picked series that are still on the list (a filter may hide some; they stay picked).
  const pickedIssues = useMemo(
    () => [...selection.ids].flatMap((k) => seriesByKey.get(k)?.comics.map((c) => c.id) ?? []),
    [selection.ids, seriesByKey],
  );

  // In title order, the first series under each letter is where the A to Z rail lands.
  const anchors = useMemo(() => {
    if (sort !== 'name' || shown.length < RAIL_FROM) return null;
    const firsts = firstOfEachLetter(shown, letterOf);
    return { letters: new Set(firsts.keys()), byKey: new Map([...firsts].map(([letter, s]) => [s.key, anchorId(letter)])) };
  }, [shown, sort]);

  return (
    // has-letter-rail is also set by the rail itself; naming it here keeps a re-render (starting
    // to select, say) from dropping it, which would widen the list and shift every card.
    <div className={`page${selection.on ? ' has-selection-bar' : ''}${anchors ? ' has-letter-rail' : ''}`}>
      <PageHeader
        title={
          <>
            Series <span className="count-pill">{shown.length.toLocaleString()}</span>
          </>
        }
      >
        {cvKey && unmatchedCount ? (
          <a className="button" href="#/match">
            <Icon name="link" size={18} />
            Match on ComicVine ({unmatchedCount.toLocaleString()})
          </a>
        ) : null}
      </PageHeader>
      <div className="toolbar" ref={toolbar}>
        <div className="segmented" role="radiogroup" aria-label="Show">
          {(Object.keys(FILTERS) as FilterKey[]).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={filter === k} className={filter === k ? 'is-on' : ''} onClick={() => setFilter(k)}>
              {FILTERS[k].label}
            </button>
          ))}
        </div>
        <div className="toolbar-group">
          <input className="input input-filter" type="search" placeholder="Filter by title" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter series by title" />
          {publishers.length > 1 ? (
            <select className="select" value={publisher} onChange={(e) => setPublisher(e.target.value)} aria-label="Publisher">
              <option value="">All publishers</option>
              {publishers.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          ) : null}
          <select className="select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort by">
            {(Object.keys(SORTS) as SortKey[]).map((k) => (
              <option key={k} value={k}>
                {SORTS[k].label}
              </option>
            ))}
          </select>
          <SelectToggle selection={selection} label="Select series to merge or archive" />
          <Menu
            label="Tidy up the library"
            trigger={
              <>
                <Icon name="sparkle" size={18} /> Tidy up
              </>
            }
            items={[
              { label: 'Find duplicates', icon: 'merge', onSelect: openDuplicates },
              { label: 'Clean up names', icon: 'sparkle', onSelect: openNameCleanup },
              { label: 'Merge publishers', icon: 'edit', onSelect: openPublishers },
              { label: archivedCount ? `Archived (${archivedCount.toLocaleString()})` : 'Archived', icon: 'archive', onSelect: () => navigate({ name: 'archived' }) },
            ]}
          />
        </div>
      </div>
      <PinnedBar
        shown={pinned}
        label="Series tools"
        title={
          <>
            Series <span className="count-pill">{shown.length.toLocaleString()}</span>
            {filter !== 'all' || publisher || q.trim() ? <span className="pinned-bar-note muted">filtered</span> : null}
          </>
        }
      >
        <select className="select pinned-bar-sort" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort series">
          {(Object.keys(SORTS) as SortKey[]).map((k) => (
            <option key={k} value={k}>
              {SORTS[k].label}
            </option>
          ))}
        </select>
        <SelectToggle selection={selection} label="Select series to merge or archive" />
      </PinnedBar>
      {selection.on ? (
        <p className="select-hint muted">Pick series, then merge them into one series or archive them. Archiving hides them here; the files stay in Dropbox.</p>
      ) : (
        <p className="drag-hint muted" aria-hidden="true">
          Drag a series onto another to file its issues there.
        </p>
      )}
      {anchors ? <LetterRail present={anchors.letters} target={anchorFor} label="Jump to series by letter" /> : null}
      {shown.length ? (
        <div className="series-grid">
          {shown.map((s) => (
            <SeriesCard
              level={2}
              key={s.key}
              series={s}
              anchor={anchors?.byKey.get(s.key)}
              selecting={selection.on}
              selected={selection.ids.has(s.key)}
              onToggle={(x) => selection.toggle(x.key)}
              onDropSeries={(fromKey, into) => {
                const from = seriesByKey.get(fromKey);
                if (from) setMerge({ from, into });
              }}
            />
          ))}
        </div>
      ) : (
        <EmptyState title="Nothing matches">
          <p>Try a different filter or publisher.</p>
        </EmptyState>
      )}
      <SelectionBar
        selection={selection}
        noun="series"
        issueCount={pickedIssues.length}
        allIds={shown.map((s) => s.key)}
        onMerge={() => setMerging(pickedIssues)}
        extra={(n) => (
          <button
            type="button"
            className="button"
            disabled={!n}
            onClick={() => {
              archiveSeries([...selection.ids].map((k) => seriesByKey.get(k)).filter((s): s is Series => !!s));
              selection.stop();
            }}
          >
            <Icon name="archive" size={18} /> Archive
          </button>
        )}
      />
      <MergeSelected comicIds={merging} onClose={() => setMerging(null)} onMoved={selection.stop} />
      {merge ? (
        <Modal
          open
          title="Move these issues?"
          onClose={() => setMerge(null)}
          footer={
            <>
              <span />
              <div className="button-row">
                <button type="button" className="button" onClick={() => setMerge(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="button button-primary"
                  autoFocus
                  onClick={() => {
                    moveComicsWithUndo(merge.from.comics, merge.into);
                    setMerge(null);
                  }}
                >
                  Move {plural(merge.from.comics.length, 'issue')}
                </button>
              </div>
            </>
          }
        >
          <p>
            File {merge.from.comics.length === 1 ? 'the issue' : `all ${merge.from.comics.length} issues`} of <strong>{seriesTitle(merge.from)}</strong> under{' '}
            <strong>{seriesTitle(merge.into)}</strong>?
          </p>
          <p className="muted">The files stay where they are in Dropbox. Every device files them the new way, and you can undo it.</p>
        </Modal>
      ) : null}
    </div>
  );
}
