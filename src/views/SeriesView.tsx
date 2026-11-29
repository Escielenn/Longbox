import { useEffect, useMemo, useState } from 'react';
import { Expandable } from '../components/About';
import { NotesSection, useAnnotationIndex, useNotesEnabled } from '../components/Annotations';
import { LinkedNotes } from '../components/LinkedNotes';
import { Stars } from '../components/Collection';
import { Cover } from '../components/Cover';
import { EditRunDialog } from '../components/EditRunDialog';
import { Icon } from '../components/Icon';
import { openAddToList, openMoveToSeries, openPrintCopies } from '../components/IssueSheet';
import { GapTile, IssueTile, dropboxWebUrl } from '../components/IssueTile';
import { MatchDialog } from '../components/MatchDialog';
import { useOffline } from '../components/OfflineControls';
import { pendingTags, saveDetailsWithToasts } from '../components/saveToFiles';
import { archiveComics, archiveSeries } from '../components/archive';
import { Menu } from '../components/Menu';
import { RenameSeriesDialog } from '../components/RenameSeriesDialog';
import { ChecklistLegend, RunChecklist } from '../components/RunChecklist';
import { EmptyState } from '../components/Shell';
import { toast } from '../components/Toast';
import { ROLE_LABELS, type CreatorRole } from '../lib/comicInfo';
import { CV_DETAIL_VERSION } from '../lib/comicvine';
import { lookUpIssues } from '../lib/cvDetails';
import { pausedText, useLookupProgress } from '../hooks/useLookups';
import { describeMissing, type RunCell } from '../lib/gaps';
import { creatorKey, fileAddedAt, noteKey, sortableName, type Comic, type Series } from '../lib/library';
import { issueLabel, plural, seriesTitle, yearsLabel } from '../lib/format';
import { navigate, openReader, routeHref } from '../router';
import { MergeSelected } from '../components/MergeSelected';
import { SelectionBar, SelectToggle, useSelection, type Selection } from '../components/Selection';
import { creditsToFill, fillMetronCredits } from '../store/metronCredits';
import { creditsSummary } from './settings/MetronSection';
import { useStore } from '../store/store';
import { useRemembered } from '../hooks/useRemembered';

/** Matched volumes whose covers this session already asked ComicVine for. */
const coversAsked = new Set<number>();
/** Matched volumes whose description and cast this session already asked for. */
const detailsAsked = new Set<number>();

/** Who's in a series: ComicVine's cast for the run, or else the characters tagged in your issues. */
function seriesCast(series: Series): string[] {
  if (series.cv?.characters?.length) return series.cv.characters.map((c) => c.name);
  const tally = new Map<string, number>();
  for (const c of series.comics) for (const n of [...c.teams, ...c.characters]) tally.set(n, (tally.get(n) ?? 0) + 1);
  return [...tally.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
}

/** Covers are looked up again after this long, for issues scanned since. */
const COVERS_STALE = 30 * 24 * 60 * 60 * 1000;

type GridItem = { kind: 'comic'; comic: Comic; at: number } | { kind: 'gap'; cells: RunCell[]; at: number };
type Filter = 'all' | 'unread' | 'rated' | 'print' | 'bookmarked' | 'notes';
type Order = 'issue' | 'added';

/** Owned issues in order, with the missing ones slotted in between. Plain runs of three or more wants share one slot. */
function gridItems(series: Series): GridItem[] {
  const items: GridItem[] = series.comics.map((c, i) => ({ kind: 'comic', comic: c, at: c.numberValue ?? 1e9 + i }));
  const missing = series.run.missing;
  const plain = (c: RunCell) => c.status === 'missing' && !series.notes.get(c.key) && Number.isInteger(c.value) && c.label === String(c.value);
  let i = 0;
  while (i < missing.length) {
    let j = i;
    if (plain(missing[i])) {
      while (j + 1 < missing.length && plain(missing[j + 1]) && missing[j + 1].value === missing[j].value + 1) j++;
    }
    const len = j - i + 1;
    if (len >= 3) items.push({ kind: 'gap', cells: missing.slice(i, j + 1), at: missing[i].value - 0.001 });
    else for (let k = i; k <= j; k++) items.push({ kind: 'gap', cells: [missing[k]], at: missing[k].value - 0.001 });
    i = j + 1;
  }
  return items.sort((a, b) => a.at - b.at);
}

/** Owned issues, the most recently added first. Missing issues have no date, so they're left out. */
function addedItems(series: Series): GridItem[] {
  return series.comics
    .map((c, i) => ({ c, i, t: fileAddedAt(c.file) }))
    .sort((a, b) => b.t - a.t || a.i - b.i)
    .map(({ c, i }) => ({ kind: 'comic', comic: c, at: i }));
}

function primaryAction(series: Series): { comic: Comic; verb: string } {
  if (series.nextUp) return { comic: series.nextUp, verb: series.nextUp.status === 'reading' ? 'Continue' : 'Read next' };
  const firstUnread = series.comics.find((c) => c.status !== 'read');
  if (firstUnread) return { comic: firstUnread, verb: series.readCount ? 'Read next' : 'Start reading' };
  return { comic: series.comics[0], verb: 'Read again' };
}

/** Links in a line, "and 12 more" after the first few (a click shows them all). */
function InlineLinks({ items, max }: { items: Array<{ href: string; label: string }>; max: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, max);
  return (
    <>
      {shown.map((it, i) => (
        <span key={it.href}>
          {i ? ', ' : ''}
          <a href={it.href}>{it.label}</a>
        </span>
      ))}
      {items.length > shown.length ? (
        <>
          {' '}
          <button type="button" className="text-button inline-more" onClick={() => setAll(true)}>
            and {items.length - shown.length} more
          </button>
        </>
      ) : null}
    </>
  );
}

function CreditRows({ series }: { series: Series }) {
  const roles = (Object.keys(series.creators) as CreatorRole[]).filter((r) => (series.creators[r] ?? []).length);
  const cvPeople = series.cv?.people ?? [];
  const names = (list: string[], max: number) => (
    <>
      {list.slice(0, max).map((n, i) => (
        <span key={n}>
          {i ? ', ' : ''}
          <a href={routeHref({ name: 'creatorDetail', key: creatorKey(n) })}>{n}</a>
        </span>
      ))}
      {list.length > max ? <span className="muted"> and {list.length - max} more</span> : null}
    </>
  );
  if (roles.length) {
    return (
      <>
        {roles.slice(0, 4).map((r) => (
          <div key={r} className="card-row">
            <dt>{ROLE_LABELS[r]}</dt>
            <dd>{names(series.creators[r]!, 3)}</dd>
          </div>
        ))}
      </>
    );
  }
  if (!cvPeople.length) return null;
  return (
    <div className="card-row">
      <dt>People</dt>
      <dd>
        {names(
          cvPeople
            .slice()
            .sort((a, b) => b.count - a.count)
            .map((p) => p.name),
          5,
        )}
      </dd>
    </div>
  );
}

/** How many tiles a long run draws at once; the rest follow while the browser is idle. */
const GRID_STEP = 120;

/**
 * The run's tiles. A long run (Detective Comics has over 1,000 issues) draws a
 * few screens' worth first and the rest in steps while idle, so the page opens
 * at once instead of waiting for every tile.
 */
function RunGrid({ series, items, selection }: { series: Series; items: GridItem[]; selection: Selection }) {
  const [shown, setShown] = useState(GRID_STEP);
  useEffect(() => {
    if (shown >= items.length) return;
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 50));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const id = idle(() => setShown((n) => n + GRID_STEP));
    return () => cancel(id);
  }, [shown, items.length]);
  const drawn = items.length > shown ? items.slice(0, shown) : items;
  return (
    <div className="issue-grid">
      {drawn.map((item) =>
        item.kind === 'comic' ? (
          <div
            key={item.comic.id}
            id={`issue-${item.comic.id}`}
            className={`issue-cell${selection.on ? ' is-selecting' : ''}${selection.ids.has(item.comic.id) ? ' is-selected' : ''}`}
          >
            <IssueTile comic={item.comic} />
            {selection.on ? (
              <button
                type="button"
                className="select-cover"
                role="checkbox"
                aria-checked={selection.ids.has(item.comic.id)}
                aria-label={item.comic.label}
                onClick={() => selection.toggle(item.comic.id)}
              >
                <span className="select-mark" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ) : (
          <div key={`gap-${item.cells[0].key}`} className={`issue-cell${item.cells.length > 1 ? ' issue-cell-wide' : ''}`}>
            <GapTile series={series} cells={item.cells} />
          </div>
        ),
      )}
    </div>
  );
}

export function SeriesView({ seriesKey }: { seriesKey: string }) {
  const series = useStore((s) => s.library.seriesByKey.get(seriesKey));
  const markRead = useStore((s) => s.markRead);
  const setSeriesOverride = useStore((s) => s.setSeriesOverride);
  const [dialog, setDialog] = useState<'run' | 'match' | 'rename' | null>(null);
  const [filter, setFilter] = useRemembered<Filter>(`series:${seriesKey}.filter`, 'all');
  const [order, setOrder] = useRemembered<Order>(`series:${seriesKey}.order`, 'issue');
  const selection = useSelection();
  const [merging, setMerging] = useState<string[] | null>(null);
  const items = useMemo(() => (series ? (order === 'added' ? addedItems(series) : gridItems(series)) : []), [series, order]);
  const cvKey = useStore((s) => s.state.settings.comicvineKey);
  const loadCvCovers = useStore((s) => s.loadCvCovers);
  const metronOn = useStore((s) => !!s.local.metron);
  const refreshCvVolume = useStore((s) => s.refreshCvVolume);
  const ensureCvDetails = useStore((s) => s.ensureCvDetails);
  const allStorylines = useStore((s) => s.library.storylines);
  const lookups = useLookupProgress();
  const cvVol = series?.cv ?? null;
  const storylines = useMemo(() => (series ? allStorylines.filter((st) => st.seriesKeys.includes(series.key)) : []), [allStorylines, series]);
  const seriesFiles = useMemo(() => (series ? series.comics.map((c) => c.file) : []), [series]);
  const offline = useOffline({ key: `series:${seriesKey}`, label: series?.name ?? 'Series' }, seriesFiles);
  const notesOn = useNotesEnabled();
  const noteIndex = useAnnotationIndex();

  // A series matched before Longbox kept descriptions and casts gets them the first time it's opened.
  useEffect(() => {
    if (!cvVol || !cvKey || detailsAsked.has(cvVol.id) || (cvVol.detailV ?? 0) >= CV_DETAIL_VERSION) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    detailsAsked.add(cvVol.id);
    ensureCvDetails(cvVol.id).catch((err) => console.warn(`ComicVine details: ${(err as Error).message}`));
  }, [cvVol, cvKey, ensureCvDetails]);

  // A series matched before covers were fetched (or long ago) gets them the first time it's opened.
  useEffect(() => {
    if (!cvVol || !cvKey || coversAsked.has(cvVol.id)) return;
    if (cvVol.coversAt && Date.now() - cvVol.coversAt < COVERS_STALE) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    coversAsked.add(cvVol.id);
    loadCvCovers(cvVol.id).catch((err) => console.warn(`ComicVine covers: ${(err as Error).message}`));
  }, [cvVol, cvKey, loadCvCovers]);

  if (!series) {
    return (
      <div className="page">
        <EmptyState title="That series isn’t in your library">
          <p>It may have been renamed or moved in Dropbox.</p>
          <a className="button" href="#/series">
            All series
          </a>
        </EmptyState>
      </div>
    );
  }

  const action = primaryAction(series);
  const run = series.run;
  // Every issue of the run and every one you have, in order, for a note on several of them.
  const runIssues = (() => {
    const out = new Map<string, { key: string; label: string; value: number }>();
    for (const c of run.cells) out.set(c.key, { key: c.key, label: `No. ${c.label}`, value: c.value });
    for (const c of series.comics) {
      const k = c.noteKey.slice(c.noteKey.indexOf('#') + 1);
      if (c.number && !out.has(k)) out.set(k, { key: k, label: issueLabel(c), value: c.numberValue ?? Number.MAX_SAFE_INTEGER });
    }
    return [...out.values()].sort((a, b) => a.value - b.value);
  })();
  const years = yearsLabel(series);
  const unreadIds = series.comics.filter((c) => c.status !== 'read').map((c) => c.id);
  const folder = series.cover.file.path.slice(0, series.cover.file.path.lastIndexOf('/'));
  const unit = series.format === 'collected' ? 'volume' : 'issue';
  const counts = {
    all: series.comics.length + run.missing.length,
    unread: unreadIds.length,
    rated: series.rating?.count ?? 0,
    print: series.printCount,
    bookmarked: series.comics.filter((c) => c.bookmarks.length).length,
    notes: 0,
  };
  const hasNotes = (it: (typeof items)[number]) =>
    notesOn && (it.kind === 'gap' ? it.cells.length === 1 && noteIndex.byIssue.has(noteKey(series.key, it.cells[0].key)) : noteIndex.byIssue.has(it.comic.noteKey));
  if (notesOn) counts.notes = items.filter(hasNotes).length;
  const visible = items.filter((it) => {
    if (filter === 'all') return true;
    if (filter === 'notes') return hasNotes(it);
    if (it.kind === 'gap') {
      if (it.cells.length !== 1) return false;
      if (filter === 'rated') return !!series.notes.get(it.cells[0].key)?.rating;
      return filter === 'print' && it.cells[0].status === 'print';
    }
    if (filter === 'unread') return it.comic.status !== 'read';
    if (filter === 'rated') return !!it.comic.rating;
    if (filter === 'print') return it.comic.print;
    return it.comic.bookmarks.length > 0;
  });
  const letter = (sortableName(series.name).match(/[a-z0-9]/i)?.[0] ?? '#').toUpperCase();
  const cast = seriesCast(series);
  const lookupIds = series.cv ? series.comics.filter((c) => c.cvIssueId && !c.cvDetail).map((c) => c.cvIssueId!) : [];
  const toSave = pendingTags(series.comics);
  const reading = action.comic.status === 'reading' && action.comic.reading ? `, page ${action.comic.reading.page + 1}` : '';

  return (
    <div className={`page page-series${selection.on ? ' has-selection-bar' : ''}`}>
      <a className="back-link" href={series.override?.archived ? '#/archived' : '#/series'}>
        <Icon name="left" size={18} />
        {series.override?.archived ? 'Archived' : 'All series'}
      </a>
      {series.override?.archived ? (
        <div className="archived-banner" role="status">
          <p>
            <strong>This series is archived.</strong> It is hidden from the rest of Longbox. The files are still in Dropbox.
          </p>
          <button type="button" className="button" onClick={() => archiveSeries([series], false)}>
            <Icon name="archive" size={18} /> Restore
          </button>
        </div>
      ) : null}
      <header className="index-card series-card-head">
        <div className="index-card-top">
          <h1 className="series-title">{series.name}</h1>
          <span className="filed">Filed under {letter}</span>
        </div>
        <div className="index-card-body">
          <div className="series-head-cover">
            <span className="mat">
              <Cover file={series.cover.file} title={series.name} number={issueLabel(series.cover)} priority={10} fallback={series.cover.cvCover} prefer={series.cover.preferCvCover} />
            </span>
          </div>
          <div className="series-head-body">
            <dl className="card-fields">
              {series.publisher ? (
                <div className="card-row">
                  <dt>Publisher</dt>
                  <dd>{series.publisher}</dd>
                </div>
              ) : null}
              <div className="card-row">
                <dt>{series.format === 'collected' ? 'Format' : 'Volume'}</dt>
                <dd>
                  {[
                    series.format === 'collected' ? 'Collected editions' : series.volumeLabel ? `Volume ${series.volumeLabel}` : null,
                    years && years !== series.volumeLabel ? (series.volumeLabel ? `your issues from ${years}` : years) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || plural(series.comics.length, unit)}
                </dd>
              </div>
              <CreditRows series={series} />
              {cast.length ? (
                <div className="card-row">
                  <dt>Characters</dt>
                  <dd>
                    <InlineLinks items={cast.map((n) => ({ href: routeHref({ name: 'characterDetail', key: creatorKey(n) }), label: n }))} max={6} />
                  </dd>
                </div>
              ) : null}
              {storylines.length ? (
                <div className="card-row">
                  <dt>Storylines</dt>
                  <dd>
                    <InlineLinks items={storylines.map((st) => ({ href: routeHref({ name: 'storylineDetail', key: st.key }), label: st.name }))} max={4} />
                  </dd>
                </div>
              ) : null}
              <div className="card-row">
                <dt>Rating</dt>
                <dd className="card-rating">
                  {series.rating ? (
                    <>
                      <Stars value={series.rating.average} label={`Average rating ${series.rating.average.toFixed(1)} out of 5`} />
                      <span>
                        {series.rating.average.toFixed(1)} average, {series.rating.count} rated
                      </span>
                    </>
                  ) : (
                    <span className="muted">Not rated yet. Rate issues from their cards.</span>
                  )}
                </dd>
              </div>
              <div className="card-row">
                <dt>On hand</dt>
                <dd>
                  {series.comics.length.toLocaleString()} digital · {series.printCount.toLocaleString()} in print
                  {offline.line ? <span className="offline-line">{offline.line}</span> : null}
                  {series.cv ? (
                    <>
                      {' · '}
                      <a className="text-link" href={series.cv.url ?? '#'} target="_blank" rel="noopener noreferrer">
                        ComicVine
                      </a>
                    </>
                  ) : null}
                </dd>
              </div>
            </dl>
            <div className="series-actions">
              <button type="button" className="button button-primary" onClick={() => openReader(action.comic.id)}>
                <Icon name="play" size={18} />
                {action.verb} {issueLabel(action.comic)}
                {reading}
              </button>
              {unreadIds.length ? (
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    markRead(unreadIds, true);
                    toast(`Marked ${plural(unreadIds.length, 'issue')} read`);
                  }}
                >
                  <Icon name="check" size={18} />
                  Mark all read
                </button>
              ) : (
                <button type="button" className="button" onClick={() => markRead(series.comics.map((c) => c.id), false)}>
                  Mark all unread
                </button>
              )}
              {series.cvId ? (
                <button
                  type="button"
                  className="button"
                  aria-pressed={!!series.override?.follow}
                  onClick={() => {
                    const follow = !series.override?.follow;
                    setSeriesOverride(series.key, { follow: follow || undefined });
                    toast(follow ? `Following ${series.name}: its new issues show under New issues` : `Stopped following ${series.name}`, 'info', follow ? { label: 'New issues', run: () => navigate({ name: 'new' }) } : undefined);
                  }}
                >
                  <Icon name={series.override?.follow ? 'check' : 'plus'} size={18} />
                  {series.override?.follow ? 'Following' : 'Follow'}
                </button>
              ) : null}
              <Menu
                label="More series options"
                items={[
                  { label: 'Note print copies', icon: 'print', onSelect: () => openPrintCopies(series.key) },
                  { label: 'Set the run', icon: 'gaps', onSelect: () => setDialog('run') },
                  { label: series.cv ? 'Change ComicVine match' : 'Match on ComicVine', icon: 'link', onSelect: () => setDialog('match') },
                  ...(series.cv && metronOn
                    ? [
                        {
                          label: 'Fill in credits from Metron',
                          icon: 'users' as const,
                          onSelect: () => {
                            const n = creditsToFill([series.key]).issues;
                            if (!n) {
                              toast('Every issue here already has its credits from Metron');
                              return;
                            }
                            toast(`Looking up credits for ${plural(n, 'issue')} on Metron`);
                            fillMetronCredits([series.key]).then(
                              (p) => toast(creditsSummary(p), p.error ? 'error' : 'info'),
                              (err) => toast((err as Error).message, 'error'),
                            );
                          },
                        },
                      ]
                    : []),
                  ...(series.cv
                    ? [
                        {
                          label: series.override?.officialCovers ? 'Use first pages as covers' : 'Use official covers',
                          icon: 'image' as const,
                          onSelect: () => {
                            const on = !series.override?.officialCovers;
                            setSeriesOverride(series.key, { officialCovers: on || undefined });
                            if (on && cvKey && !series.cv!.covers) loadCvCovers(series.cv!.id).catch(() => undefined);
                            toast(on ? `${series.name} shows ComicVine’s official covers, on all your devices` : `${series.name} shows each file’s first page again`);
                          },
                        },
                      ]
                    : []),
                  ...(series.cv && cvKey
                    ? [
                        {
                          label: 'Refresh from ComicVine',
                          icon: 'sync' as const,
                          onSelect: () => {
                            const vol = series.cv!;
                            coversAsked.add(vol.id);
                            toast('Checking ComicVine');
                            refreshCvVolume(vol.id).then(
                              ({ issues, covers }) => toast(`Updated from ComicVine: ${plural(issues, 'issue')}, ${plural(covers, 'cover')}`),
                              (err) => toast((err as Error).message, 'error'),
                            );
                          },
                        },
                      ]
                    : []),
                  ...(series.cv && cvKey && lookupIds.length
                    ? [
                        {
                          label: `Look up ${plural(lookupIds.length, 'issue')} on ComicVine`,
                          icon: 'mask' as const,
                          onSelect: () => {
                            const n = lookUpIssues(lookupIds);
                            toast(
                              n
                                ? `Looking up ${plural(n, 'issue')} on ComicVine. Descriptions, characters and storylines fill in as they arrive.`
                                : 'Those are already being looked up',
                            );
                          },
                        },
                      ]
                    : []),
                  { label: 'Rename series', icon: 'edit', onSelect: () => setDialog('rename') },
                  ...(toSave.length
                    ? [
                        {
                          label: `Save details into ${plural(toSave.length, 'file')}`,
                          icon: 'download' as const,
                          onSelect: () => {
                            if (toSave.length > 1 && !window.confirm(`Write Longbox’s details into the ComicInfo.xml of ${plural(toSave.length, 'CBZ file')} in Dropbox, so other comic apps see them? The pages stay as they are.`)) return;
                            void saveDetailsWithToasts(toSave.map((x) => x.comic));
                          },
                        },
                      ]
                    : []),
                  { label: 'Move all issues to another series', icon: 'move', onSelect: () => openMoveToSeries(series.comics.map((c) => c.id)) },
                  { label: 'Add the series to a reading list', icon: 'list', onSelect: () => openAddToList(series.comics, series.name) },
                  ...(offline.item ? [offline.item] : []),
                  {
                    label: series.manga ? 'Read left to right' : 'Read right to left (manga)',
                    icon: 'direction',
                    onSelect: () => {
                      setSeriesOverride(series.key, { manga: !series.manga });
                      toast(series.manga ? 'Pages will turn left to right' : 'Pages will turn right to left');
                    },
                  },
                  { label: 'Open folder in Dropbox', icon: 'external', onSelect: () => window.open(dropboxWebUrl(`${folder}/`), '_blank', 'noopener') },
                  series.override?.archived
                    ? { label: 'Restore from the archive', icon: 'archive', onSelect: () => archiveSeries([series], false) }
                    : { label: 'Archive series', icon: 'archive', onSelect: () => archiveSeries([series]) },
                ]}
              />
            </div>
          </div>
        </div>
      </header>

      {series.cv?.description || series.cv?.deck ? (
        <section className="about-panel" aria-label="About the series">
          <div className="section-head">
            <h2>About</h2>
          </div>
          {series.cv.deck ? <p className="about-deck">{series.cv.deck}</p> : null}
          {series.cv.description ? <Expandable text={series.cv.description} source="comicvine" url={series.cv.url} limit={420} /> : null}
        </section>
      ) : null}

      <NotesSection page anchor={{ kind: 'series', key: series.key }} label={series.name} ids={noteIndex.bySeries.get(series.key) ?? []} runIssues={runIssues} />
      <LinkedNotes page targetId={`series:${series.key}`} exclude={noteIndex.bySeries.get(series.key)} />

      {run.cells.length ? (
        <section className="run-panel" aria-label="Checklist">
          <div className="section-head">
            <h2>Checklist</h2>
            <button type="button" className="text-button" onClick={() => setDialog('run')}>
              {run.source === 'ranges' ? 'Custom run' : run.source === 'comicvine' ? 'From ComicVine' : 'Set the run'}
            </button>
          </div>
          <RunChecklist series={series} />
          <div className="run-foot">
            <ChecklistLegend />
            <p className="run-summary">
              {run.complete ? (
                <span>Complete: all {plural(run.expectedCount, unit)} of the run</span>
              ) : (
                <>
                  <span>
                    {run.ownedInRun.toLocaleString()} of {run.expectedCount.toLocaleString()} digital
                  </span>
                  {run.printOnly.length ? <span>{run.printOnly.length.toLocaleString()} more in print</span> : null}
                  {run.wanted.length ? <span className="is-wanted">Wanted: {describeMissing(run.wanted, 8)}</span> : null}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      const list = run.wanted.length ? run.wanted : run.missing;
                      void navigator.clipboard?.writeText(`${seriesTitle(series)}: ${describeMissing(list)}`);
                      toast('Want list copied');
                    }}
                  >
                    <Icon name="copy" size={16} />
                    Copy want list
                  </button>
                </>
              )}
            </p>
          </div>
          {run.extras.length ? <p className="run-extras">Also on hand outside the run: {run.extras.map((n) => `No. ${n}`).join(', ')}.</p> : null}
        </section>
      ) : null}

      <section className="issues-panel" aria-label="Issues">
        <div className="section-head">
          <h2>Issues</h2>
          <div className="toolbar-group">
            <div className="chips" role="group" aria-label="Show">
              {(
                [
                  ['all', 'All'],
                  ['unread', 'Unread'],
                  ['rated', 'Rated'],
                  ['print', 'In print'],
                  ['bookmarked', 'Bookmarked'],
                  ['notes', 'Has notes'],
                ] as Array<[Filter, string]>
              ).map(([k, label]) =>
                k === 'all' || counts[k] ? (
                  <button key={k} type="button" className="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>
                    {label} <span className="chip-count">{counts[k].toLocaleString()}</span>
                  </button>
                ) : null,
              )}
            </div>
            <select className="select" value={order} onChange={(e) => setOrder(e.target.value as Order)} aria-label="Order issues by">
              <option value="issue">Issue order</option>
              <option value="added">Date added (newest first)</option>
            </select>
            <SelectToggle selection={selection} label="Select issues to move or archive" />
          </div>
        </div>
        {lookups?.running && series.comics.some((c) => c.cvIssueId && lookupIds.includes(c.cvIssueId)) ? (
          <p className="lookup-status" role="status">
            Looking up issues on ComicVine: {lookups.done.toLocaleString()} of {lookups.total.toLocaleString()}
            {lookups.pausedUntil ? `. ${pausedText(lookups)}` : ''}
          </p>
        ) : null}
        <RunGrid key={`${series.key}|${filter}|${order}`} series={series} items={visible} selection={selection} />
        {!visible.length ? <p className="muted">Nothing here with that filter.</p> : null}
        {series.cv && series.cvCovers && run.missing.some((c) => series.cvCovers![c.key]) ? (
          <p className="cv-credit">
            Covers of issues you don’t have come from{' '}
            <a className="text-link" href={series.cv.url ?? 'https://comicvine.gamespot.com/'} target="_blank" rel="noopener noreferrer">
              ComicVine
            </a>
            .
          </p>
        ) : null}
      </section>

      <SelectionBar
        selection={selection}
        noun="issue"
        action="Move to one series"
        allIds={visible.flatMap((it) => (it.kind === 'comic' ? [it.comic.id] : []))}
        onMerge={() => setMerging(series.comics.filter((c) => selection.ids.has(c.id)).map((c) => c.id))}
        extra={(n) => (
          <button
            type="button"
            className="button"
            disabled={!n}
            onClick={() => {
              archiveComics(series.comics.filter((c) => selection.ids.has(c.id)));
              selection.stop();
            }}
          >
            <Icon name="archive" size={18} /> Archive
          </button>
        )}
      />
      <MergeSelected merge={false} comicIds={merging} onClose={() => setMerging(null)} onMoved={selection.stop} />
      {dialog === 'run' ? <EditRunDialog series={series} onClose={() => setDialog(null)} /> : null}
      {dialog === 'match' ? <MatchDialog series={series} onClose={() => setDialog(null)} /> : null}
      {dialog === 'rename' ? <RenameSeriesDialog series={series} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
