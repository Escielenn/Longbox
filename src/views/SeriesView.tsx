import { useMemo, useState } from 'react';
import { Cover } from '../components/Cover';
import { Icon } from '../components/Icon';
import { GapTile, IssueTile, dropboxWebUrl } from '../components/IssueTile';
import { Menu } from '../components/Menu';
import { RunLegend, RunStrip } from '../components/RunStrip';
import { EmptyState } from '../components/Shell';
import { toast } from '../components/Toast';
import { EditRunDialog } from '../components/EditRunDialog';
import { MatchDialog } from '../components/MatchDialog';
import { RenameSeriesDialog } from '../components/RenameSeriesDialog';
import { ROLE_LABELS, type CreatorRole } from '../lib/comicInfo';
import { describeMissing, issueKey } from '../lib/gaps';
import { creatorKey, type Comic, type Series } from '../lib/library';
import { issueLabel, plural, yearsLabel } from '../lib/format';
import { openReader, routeHref } from '../router';
import { useStore } from '../store/store';

type GridItem = { kind: 'comic'; comic: Comic; at: number } | { kind: 'gap'; from: string; to?: string; at: number };

/** Owned issues in order, with the missing ones slotted in between. */
function gridItems(series: Series): GridItem[] {
  const items: GridItem[] = series.comics.map((c, i) => ({ kind: 'comic', comic: c, at: c.numberValue ?? 1e9 + i }));
  const missing = series.run.missing;
  let i = 0;
  while (i < missing.length) {
    let j = i;
    while (
      j + 1 < missing.length &&
      Number.isInteger(missing[j].value) &&
      missing[j + 1].value === missing[j].value + 1 &&
      missing[j + 1].label === String(missing[j + 1].value)
    ) {
      j++;
    }
    const len = j - i + 1;
    if (len >= 3) items.push({ kind: 'gap', from: missing[i].label, to: missing[j].label, at: missing[i].value - 0.001 });
    else for (let k = i; k <= j; k++) items.push({ kind: 'gap', from: missing[k].label, at: missing[k].value - 0.001 });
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

function Credits({ series }: { series: Series }) {
  const roles = (Object.keys(series.creators) as CreatorRole[]).filter((r) => (series.creators[r] ?? []).length);
  const cvPeople = series.cv?.people ?? [];
  if (!roles.length && !cvPeople.length) return null;
  return (
    <dl className="credits">
      {roles.slice(0, 5).map((r) => (
        <div key={r} className="credit">
          <dt>{ROLE_LABELS[r]}</dt>
          <dd>
            {series.creators[r]!.slice(0, 4).map((n, i) => (
              <span key={n}>
                {i ? ', ' : ''}
                <a href={routeHref({ name: 'creatorDetail', key: creatorKey(n) })}>{n}</a>
              </span>
            ))}
            {series.creators[r]!.length > 4 ? <span className="muted"> and {series.creators[r]!.length - 4} more</span> : null}
          </dd>
        </div>
      ))}
      {!roles.length && cvPeople.length ? (
        <div className="credit">
          <dt>People</dt>
          <dd>
            {cvPeople
              .slice()
              .sort((a, b) => b.count - a.count)
              .slice(0, 6)
              .map((p, i) => (
                <span key={p.name}>
                  {i ? ', ' : ''}
                  <a href={routeHref({ name: 'creatorDetail', key: creatorKey(p.name) })}>{p.name}</a>
                </span>
              ))}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

export function SeriesView({ seriesKey }: { seriesKey: string }) {
  const series = useStore((s) => s.library.seriesByKey.get(seriesKey));
  const markRead = useStore((s) => s.markRead);
  const setSeriesOverride = useStore((s) => s.setSeriesOverride);
  const [dialog, setDialog] = useState<'run' | 'match' | 'rename' | null>(null);
  const items = useMemo(() => (series ? gridItems(series) : []), [series]);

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

  const onCell = (cellKey: string) => {
    const comic = series.comics.find((c) => c.number != null && issueKey(c.number, c.numberValue) === cellKey);
    if (comic) {
      document.getElementById(`issue-${comic.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  return (
    <div className="page page-series">
      <a className="back-link" href="#/series">
        <Icon name="left" size={18} />
        Series
      </a>
      <header className="series-head">
        <div className="series-head-cover">
          <Cover file={series.cover.file} title={series.name} number={issueLabel(series.cover)} priority={10} />
        </div>
        <div className="series-head-body">
          <h1 className="series-title">{series.name}</h1>
          <p className="series-facts">
            {series.volumeLabel ? <span>Volume {series.volumeLabel}</span> : null}
            {series.publisher ? <span>{series.publisher}</span> : null}
            {years ? <span>{years}</span> : null}
            <span>{plural(series.comics.length, series.format === 'collected' ? 'volume' : 'issue')}</span>
            {series.cv ? (
              <a className="text-link" href={series.cv.url ?? '#'} target="_blank" rel="noopener noreferrer">
                ComicVine
              </a>
            ) : null}
          </p>
          <Credits series={series} />
          <div className="series-actions">
            <button type="button" className="button button-primary" onClick={() => openReader(action.comic.id)}>
              <Icon name="play" size={18} />
              {action.verb} {issueLabel(action.comic)}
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
                { label: 'Set the run', icon: 'gaps', onSelect: () => setDialog('run') },
                { label: series.cv ? 'Change ComicVine match' : 'Match on ComicVine', icon: 'link', onSelect: () => setDialog('match') },
                { label: 'Rename series', icon: 'edit', onSelect: () => setDialog('rename') },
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
      </header>

      {run.cells.length ? (
        <section className="run-panel" aria-label="Run">
          <div className="section-head">
            <h2>The run</h2>
            <button type="button" className="text-button" onClick={() => setDialog('run')}>
              {run.source === 'ranges' ? 'Custom run' : run.source === 'comicvine' ? 'From ComicVine' : 'Set the run'}
            </button>
          </div>
          <RunStrip run={run} size="large" onSelect={(cell) => onCell(cell.key)} />
          <div className="run-foot">
            <RunLegend />
            <p className="run-summary">
              {run.complete ? (
                <strong>Complete: all {plural(run.expectedCount, 'issue')} of the run.</strong>
              ) : (
                <>
                  <strong>
                    {run.ownedInRun.toLocaleString()} of {run.expectedCount.toLocaleString()}
                  </strong>{' '}
                  owned. Missing {describeMissing(run.missing, 10)}.
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(`${series.name}${series.volumeLabel ? ` (${series.volumeLabel})` : ''}: ${describeMissing(run.missing)}`);
                      toast('Missing issues copied');
                    }}
                  >
                    <Icon name="copy" size={16} />
                    Copy
                  </button>
                </>
              )}
            </p>
          </div>
          {run.extras.length ? <p className="run-extras">Also owned outside the run: {run.extras.map((n) => `#${n}`).join(', ')}.</p> : null}
        </section>
      ) : null}

      <section aria-label="Issues">
        <div className="issue-grid">
          {items.map((item) =>
            item.kind === 'comic' ? (
              <div key={item.comic.id} id={`issue-${item.comic.id}`} className="issue-cell">
                <IssueTile comic={item.comic} />
              </div>
            ) : (
              <div key={`gap-${item.from}`} className={`issue-cell${item.to ? ' issue-cell-wide' : ''}`}>
                <GapTile from={item.from} to={item.to} />
              </div>
            ),
          )}
        </div>
      </section>

      {dialog === 'run' ? <EditRunDialog series={series} onClose={() => setDialog(null)} /> : null}
      {dialog === 'match' ? <MatchDialog series={series} onClose={() => setDialog(null)} /> : null}
      {dialog === 'rename' ? <RenameSeriesDialog series={series} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
