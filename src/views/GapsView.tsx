import { useMemo, useState } from 'react';
import { RunLegend, RunStrip } from '../components/RunStrip';
import { EmptyState, PageHeader } from '../components/Shell';
import { Icon } from '../components/Icon';
import { toast } from '../components/Toast';
import { describeMissing, type RunCell } from '../lib/gaps';
import { sortableName, type Series } from '../lib/library';
import { plural, seriesTitle } from '../lib/format';
import { naturalCompare } from '../lib/naturalSort';
import { routeHref } from '../router';
import { useStore } from '../store/store';

type SortKey = 'complete' | 'fewest' | 'most' | 'name';
type FilterKey = 'all' | 'close' | 'few';

type Gaps = (s: Series) => RunCell[];

function sorts(gaps: Gaps): Record<SortKey, { label: string; fn: (a: Series, b: Series) => number }> {
  return {
    complete: { label: 'Closest to complete', fn: (a, b) => ratio(b, gaps) - ratio(a, gaps) },
    fewest: { label: 'Fewest missing', fn: (a, b) => gaps(a).length - gaps(b).length },
    most: { label: 'Most missing', fn: (a, b) => gaps(b).length - gaps(a).length },
    name: { label: 'Title', fn: (a, b) => naturalCompare(sortableName(a.name), sortableName(b.name)) },
  };
}

function filters(gaps: Gaps): Record<FilterKey, { label: string; test: (s: Series) => boolean }> {
  return {
    all: { label: 'All gaps', test: () => true },
    close: { label: '75% or more on hand', test: (s) => ratio(s, gaps) >= 0.75 },
    few: { label: '5 or fewer missing', test: (s) => gaps(s).length <= 5 },
  };
}

function ratio(s: Series, gaps: Gaps): number {
  return 1 - gaps(s).length / Math.max(1, s.run.expectedCount);
}

function wantList(series: Series[], gaps: Gaps): string {
  return series.map((s) => `${seriesTitle(s)}${s.publisher ? `, ${s.publisher}` : ''}: ${describeMissing(gaps(s))}`).join('\n');
}

function csv(series: Series[], gaps: Gaps): string {
  const rows = [['Series', 'Volume', 'Publisher', 'Issue', 'Own in print', 'Run source']];
  for (const s of series) {
    for (const m of gaps(s)) rows.push([s.name, s.volumeLabel ?? '', s.publisher ?? '', m.label, m.status === 'print' ? 'yes' : '', s.run.source]);
  }
  return rows.map((r) => r.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\n');
}

export function GapsView() {
  const all = useStore((s) => s.library.series);
  const gapStart = useStore((s) => s.state.settings.gapStart);
  const setSettings = useStore((s) => s.setSettings);
  const [sort, setSort] = useState<SortKey>('complete');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [skipPrint, setSkipPrint] = useState(false);
  const gaps: Gaps = useMemo(() => (skipPrint ? (s: Series) => s.run.wanted : (s: Series) => s.run.missing), [skipPrint]);
  const SORTS = useMemo(() => sorts(gaps), [gaps]);
  const FILTERS = useMemo(() => filters(gaps), [gaps]);

  const withGaps = useMemo(() => all.filter((s) => gaps(s).length > 0), [all, gaps]);
  const shown = useMemo(
    () => withGaps.filter(FILTERS[filter].test).sort((a, b) => SORTS[sort].fn(a, b) || naturalCompare(a.name, b.name)),
    [withGaps, filter, sort, FILTERS, SORTS],
  );
  const complete = all.filter((s) => s.run.complete && s.run.expectedCount > 1).length;
  const missingTotal = shown.reduce((n, s) => n + gaps(s).length, 0);
  const printTotal = all.reduce((n, s) => n + s.run.printOnly.length, 0);

  const download = () => {
    const blob = new Blob([csv(shown, gaps)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'longbox-missing-issues.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div className="page">
      <PageHeader title="Gaps">
        {shown.length ? (
          <>
            <button
              type="button"
              className="button"
              onClick={() => {
                void navigator.clipboard?.writeText(wantList(shown, gaps));
                toast(`Want list copied: ${plural(missingTotal, 'issue')}`);
              }}
            >
              <Icon name="copy" size={18} />
              Copy want list
            </button>
            <button type="button" className="button" onClick={download}>
              <Icon name="download" size={18} />
              CSV
            </button>
          </>
        ) : null}
      </PageHeader>

      <div className="toolbar">
        <div className="segmented" role="radiogroup" aria-label="Count gaps from">
          <span className="segmented-label">Count from</span>
          <button type="button" role="radio" aria-checked={gapStart === 'one'} className={gapStart === 'one' ? 'is-on' : ''} onClick={() => setSettings({ gapStart: 'one' })}>
            Issue #1
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={gapStart === 'first-owned'}
            className={gapStart === 'first-owned' ? 'is-on' : ''}
            onClick={() => setSettings({ gapStart: 'first-owned' })}
          >
            My first issue
          </button>
        </div>
        <label className="check">
          <input type="checkbox" checked={skipPrint} onChange={(e) => setSkipPrint(e.target.checked)} />
          <span>Leave out issues I own in print{printTotal ? ` (${printTotal.toLocaleString()})` : ''}</span>
        </label>
        <div className="toolbar-group">
          <select className="select" value={filter} onChange={(e) => setFilter(e.target.value as FilterKey)} aria-label="Show">
            {(Object.keys(FILTERS) as FilterKey[]).map((k) => (
              <option key={k} value={k}>
                {FILTERS[k].label}
              </option>
            ))}
          </select>
          <select className="select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort by">
            {(Object.keys(SORTS) as SortKey[]).map((k) => (
              <option key={k} value={k}>
                {SORTS[k].label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {withGaps.length ? (
        <>
          <p className="lede">
            {plural(missingTotal, 'issue')} missing from your digital runs across {plural(shown.length, 'series', 'series')}
            {!skipPrint && printTotal ? `, ${printTotal.toLocaleString()} of them on your print shelf` : ''}
            {complete ? `. ${plural(complete, 'run')} complete.` : '.'}
          </p>
          <RunLegend />
          <ol className="gap-list">
            {shown.map((s) => (
              <li key={s.key} className="gap-row">
                <div className="gap-title">
                  <a href={routeHref({ name: 'seriesDetail', key: s.key })}>{s.name}</a>
                  <span className="muted">{[s.volumeLabel, s.publisher].filter(Boolean).join(', ')}</span>
                </div>
                <div className="gap-strip">
                  <RunStrip run={s.run} />
                </div>
                <div className="gap-count">
                  <strong>{s.run.ownedInRun.toLocaleString()}</strong>
                  <span className="muted"> of {s.run.expectedCount.toLocaleString()}</span>
                </div>
                <p className="gap-missing">
                  {s.run.wanted.length ? <span className="is-wanted">Wanted {describeMissing(s.run.wanted, 12)}</span> : null}
                  {!skipPrint && s.run.printOnly.length ? <span className="is-print">In print {describeMissing(s.run.printOnly, 8)}</span> : null}
                </p>
                <button
                  type="button"
                  className="icon-button gap-copy"
                  aria-label={`Copy missing issues of ${seriesTitle(s)}`}
                  onClick={() => {
                    void navigator.clipboard?.writeText(wantList([s], gaps));
                    toast('Copied');
                  }}
                >
                  <Icon name="copy" size={18} />
                </button>
              </li>
            ))}
          </ol>
          {!shown.length ? (
            <EmptyState title="No series match that filter">
              <p>Every gap is bigger than this filter allows. Try All gaps.</p>
            </EmptyState>
          ) : null}
        </>
      ) : (
        <EmptyState title={all.length ? 'No gaps. Every run is complete.' : 'No series yet'}>
          <p>
            {all.length
              ? 'Longbox counts issue numbers in each series. When a number between your first and last issue is missing, it shows up here.'
              : 'Add a Dropbox folder in Settings to get started.'}
          </p>
        </EmptyState>
      )}
    </div>
  );
}
