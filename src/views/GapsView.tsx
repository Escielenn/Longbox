import { useMemo, useState } from 'react';
import { RunLegend, RunStrip } from '../components/RunStrip';
import { EmptyState, PageHeader } from '../components/Shell';
import { Icon } from '../components/Icon';
import { toast } from '../components/Toast';
import { describeMissing } from '../lib/gaps';
import { sortableName, type Series } from '../lib/library';
import { plural, seriesTitle } from '../lib/format';
import { naturalCompare } from '../lib/naturalSort';
import { routeHref } from '../router';
import { useStore } from '../store/store';

type SortKey = 'complete' | 'fewest' | 'most' | 'name';
type FilterKey = 'all' | 'close' | 'few';

const SORTS: Record<SortKey, { label: string; fn: (a: Series, b: Series) => number }> = {
  complete: { label: 'Closest to complete', fn: (a, b) => ratio(b) - ratio(a) },
  fewest: { label: 'Fewest missing', fn: (a, b) => a.run.missing.length - b.run.missing.length },
  most: { label: 'Most missing', fn: (a, b) => b.run.missing.length - a.run.missing.length },
  name: { label: 'Title', fn: (a, b) => naturalCompare(sortableName(a.name), sortableName(b.name)) },
};

const FILTERS: Record<FilterKey, { label: string; test: (s: Series) => boolean }> = {
  all: { label: 'All gaps', test: () => true },
  close: { label: '75% or more owned', test: (s) => ratio(s) >= 0.75 },
  few: { label: '5 or fewer missing', test: (s) => s.run.missing.length <= 5 },
};

function ratio(s: Series): number {
  return s.run.ownedInRun / Math.max(1, s.run.expectedCount);
}

function wantList(series: Series[]): string {
  return series.map((s) => `${seriesTitle(s)}${s.publisher ? `, ${s.publisher}` : ''}: ${describeMissing(s.run.missing)}`).join('\n');
}

function csv(series: Series[]): string {
  const rows = [['Series', 'Volume', 'Publisher', 'Issue', 'Run source']];
  for (const s of series) {
    for (const m of s.run.missing) rows.push([s.name, s.volumeLabel ?? '', s.publisher ?? '', m.label, s.run.source]);
  }
  return rows.map((r) => r.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\n');
}

export function GapsView() {
  const all = useStore((s) => s.library.series);
  const gapStart = useStore((s) => s.state.settings.gapStart);
  const setSettings = useStore((s) => s.setSettings);
  const [sort, setSort] = useState<SortKey>('complete');
  const [filter, setFilter] = useState<FilterKey>('all');

  const withGaps = useMemo(() => all.filter((s) => s.run.missing.length > 0), [all]);
  const shown = useMemo(
    () => withGaps.filter(FILTERS[filter].test).sort((a, b) => SORTS[sort].fn(a, b) || naturalCompare(a.name, b.name)),
    [withGaps, filter, sort],
  );
  const complete = all.filter((s) => s.run.complete && s.run.expectedCount > 1).length;
  const missingTotal = shown.reduce((n, s) => n + s.run.missing.length, 0);

  const download = () => {
    const blob = new Blob([csv(shown)], { type: 'text/csv' });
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
                void navigator.clipboard?.writeText(wantList(shown));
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
            {plural(missingTotal, 'issue')} missing across {plural(shown.length, 'series', 'series')}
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
                <p className="gap-missing">Missing {describeMissing(s.run.missing, 14)}</p>
                <button
                  type="button"
                  className="icon-button gap-copy"
                  aria-label={`Copy missing issues of ${seriesTitle(s)}`}
                  onClick={() => {
                    void navigator.clipboard?.writeText(wantList([s]));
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
