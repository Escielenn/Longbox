import { useEffect, useMemo, useState } from 'react';
import { Stars } from '../components/Collection';
import { Cover } from '../components/Cover';
import { EditRunDialog } from '../components/EditRunDialog';
import { Icon } from '../components/Icon';
import { openMoveToSeries, openPrintCopies } from '../components/IssueSheet';
import { GapTile, IssueTile, dropboxWebUrl } from '../components/IssueTile';
import { MatchDialog } from '../components/MatchDialog';
import { Menu } from '../components/Menu';
import { RenameSeriesDialog } from '../components/RenameSeriesDialog';
import { ChecklistLegend, RunChecklist } from '../components/RunChecklist';
import { EmptyState } from '../components/Shell';
import { toast } from '../components/Toast';
import { ROLE_LABELS, type CreatorRole } from '../lib/comicInfo';
import { describeMissing, type RunCell } from '../lib/gaps';
import { creatorKey, sortableName, type Comic, type Series } from '../lib/library';
import { issueLabel, plural, seriesTitle, yearsLabel } from '../lib/format';
import { openReader, routeHref } from '../router';
import { useStore } from '../store/store';

/** Matched volumes whose covers this session already asked ComicVine for. */
const coversAsked = new Set<number>();
/** Covers are looked up again after this long, for issues scanned since. */
const COVERS_STALE = 30 * 24 * 60 * 60 * 1000;

type GridItem = { kind: 'comic'; comic: Comic; at: number } | { kind: 'gap'; cells: RunCell[]; at: number };
type Filter = 'all' | 'unread' | 'rated' | 'print' | 'bookmarked';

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

function primaryAction(series: Series): { comic: Comic; verb: string } {
  if (series.nextUp) return { comic: series.nextUp, verb: series.nextUp.status === 'reading' ? 'Continue' : 'Read next' };
  const firstUnread = series.comics.find((c) => c.status !== 'read');
  if (firstUnread) return { comic: firstUnread, verb: series.readCount ? 'Read next' : 'Start reading' };
  return { comic: series.comics[0], verb: 'Read again' };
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

export function SeriesView({ seriesKey }: { seriesKey: string }) {
  const series = useStore((s) => s.library.seriesByKey.get(seriesKey));
  const markRead = useStore((s) => s.markRead);
  const setSeriesOverride = useStore((s) => s.setSeriesOverride);
  const [dialog, setDialog] = useState<'run' | 'match' | 'rename' | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const items = useMemo(() => (series ? gridItems(series) : []), [series]);
  const cvKey = useStore((s) => s.state.settings.comicvineKey);
  const loadCvCovers = useStore((s) => s.loadCvCovers);
  const refreshCvVolume = useStore((s) => s.refreshCvVolume);
  const cvVol = series?.cv ?? null;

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
  };
  const visible = items.filter((it) => {
    if (filter === 'all') return true;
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
  const reading = action.comic.status === 'reading' && action.comic.reading ? `, page ${action.comic.reading.page + 1}` : '';

  return (
    <div className="page page-series">
      <a className="back-link" href="#/series">
        <Icon name="left" size={18} />
        All series
      </a>
      <header className="index-card series-card-head">
        <div className="index-card-top">
          <h1 className="series-title">{series.name}</h1>
          <span className="filed">Filed under {letter}</span>
        </div>
        <div className="index-card-body">
          <div className="series-head-cover">
            <span className="mat">
              <Cover file={series.cover.file} title={series.name} number={issueLabel(series.cover)} priority={10} fallback={series.cover.cvCover} />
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
              <Menu
                label="More series options"
                items={[
                  { label: 'Note print copies', icon: 'print', onSelect: () => openPrintCopies(series.key) },
                  { label: 'Set the run', icon: 'gaps', onSelect: () => setDialog('run') },
                  { label: series.cv ? 'Change ComicVine match' : 'Match on ComicVine', icon: 'link', onSelect: () => setDialog('match') },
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
                  { label: 'Rename series', icon: 'edit', onSelect: () => setDialog('rename') },
                  { label: 'Move all issues to another series', icon: 'move', onSelect: () => openMoveToSeries(series.comics.map((c) => c.id)) },
                  {
                    label: series.manga ? 'Read left to right' : 'Read right to left (manga)',
                    icon: 'direction',
                    onSelect: () => {
                      setSeriesOverride(series.key, { manga: !series.manga });
                      toast(series.manga ? 'Pages will turn left to right' : 'Pages will turn right to left');
                    },
                  },
                  { label: 'Open folder in Dropbox', icon: 'external', onSelect: () => window.open(dropboxWebUrl(`${folder}/`), '_blank', 'noopener') },
                ]}
              />
            </div>
          </div>
        </div>
      </header>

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
          <div className="chips" role="group" aria-label="Show">
            {(
              [
                ['all', 'All'],
                ['unread', 'Unread'],
                ['rated', 'Rated'],
                ['print', 'In print'],
                ['bookmarked', 'Bookmarked'],
              ] as Array<[Filter, string]>
            ).map(([k, label]) =>
              k === 'all' || counts[k] ? (
                <button key={k} type="button" className="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>
                  {label} <span className="chip-count">{counts[k].toLocaleString()}</span>
                </button>
              ) : null,
            )}
          </div>
        </div>
        <div className="issue-grid">
          {visible.map((item) =>
            item.kind === 'comic' ? (
              <div key={item.comic.id} id={`issue-${item.comic.id}`} className="issue-cell">
                <IssueTile comic={item.comic} />
              </div>
            ) : (
              <div key={`gap-${item.cells[0].key}`} className={`issue-cell${item.cells.length > 1 ? ' issue-cell-wide' : ''}`}>
                <GapTile series={series} cells={item.cells} />
              </div>
            ),
          )}
        </div>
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

      {dialog === 'run' ? <EditRunDialog series={series} onClose={() => setDialog(null)} /> : null}
      {dialog === 'match' ? <MatchDialog series={series} onClose={() => setDialog(null)} /> : null}
      {dialog === 'rename' ? <RenameSeriesDialog series={series} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
