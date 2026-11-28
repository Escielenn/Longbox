import { useMemo } from 'react';
import { RunLegend, RunStrip } from '../components/RunStrip';
import { EmptyState, PageHeader } from '../components/Shell';
import { Icon } from '../components/Icon';
import { toast } from '../components/Toast';
import { describeMissing, issueKey, type RunCell } from '../lib/gaps';
import { gapLabel, sortableName, type Library, type Series, type StorylineGap } from '../lib/library';
import { normalizeIssueNumber } from '../lib/parseFilename';
import { plural, seriesTitle } from '../lib/format';
import { naturalCompare } from '../lib/naturalSort';
import { routeHref } from '../router';
import { useStore } from '../store/store';
import { saveBlob, toCsv } from '../lib/saveFile';
import { SHOP_NAME, shopCollectedUrl, shopIssueUrl } from '../lib/shop';
import { useRemembered } from '../hooks/useRemembered';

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

/** A storyline or reading list with issues you don't have. */
interface OrderGaps {
  key: string;
  kind: 'storyline' | 'list';
  name: string;
  href: string;
  total: number;
  owned: number;
  missing: StorylineGap[];
}

/** Where a missing storyline or list issue sits among your series' gaps: series key and issue key. */
function gapCell(g: StorylineGap): string | null {
  if (!g.seriesKey || !g.number) return null;
  const n = normalizeIssueNumber(g.number);
  return `${g.seriesKey}|${n ? issueKey(n.number, n.value) : g.number.toUpperCase()}`;
}

/** The storylines from ComicVine and the reading lists with issues you lack, print copies left out if asked. */
function orderGaps(library: Library, skipPrint: boolean): OrderGaps[] {
  const inPrint = (g: StorylineGap) => {
    if (!skipPrint || !g.seriesKey || !g.number) return false;
    const n = normalizeIssueNumber(g.number);
    return !!library.seriesByKey.get(g.seriesKey)?.notes.get(n ? issueKey(n.number, n.value) : g.number.toUpperCase())?.print;
  };
  const missingOf = (entries: Library['storylines'][number]['entries']) =>
    entries.filter((e): e is StorylineGap => e.kind === 'missing' && !inPrint(e));
  return [
    ...library.storylines
      .filter((st) => st.complete)
      .map((st) => ({
        key: `s:${st.key}`,
        kind: 'storyline' as const,
        name: st.name,
        href: routeHref({ name: 'storylineDetail', key: st.key }),
        total: st.entries.length,
        owned: st.owned,
        missing: missingOf(st.entries),
      })),
    ...library.lists.map((l) => ({
      key: `l:${l.id}`,
      kind: 'list' as const,
      name: l.name,
      href: routeHref({ name: 'listDetail', id: l.id }),
      total: l.entries.length,
      owned: l.owned,
      missing: missingOf(l.entries),
    })),
  ]
    .filter((o) => o.missing.length > 0)
    .sort((a, b) => b.owned / Math.max(1, b.total) - a.owned / Math.max(1, a.total) || naturalCompare(a.name, b.name));
}

function wantList(series: Series[], gaps: Gaps, orders: OrderGaps[] = []): string {
  return [
    ...series.map((s) => `${seriesTitle(s)}${s.publisher ? `, ${s.publisher}` : ''}: ${describeMissing(gaps(s))}`),
    ...orders.map((o) => `${o.name}: ${o.missing.map(gapLabel).join(', ')}`),
  ].join('\n');
}

function csv(series: Series[], gaps: Gaps, orders: OrderGaps[], library: Library): string {
  // Each missing issue once: a storyline or list it's in is named beside it.
  const named = new Map<string, string[]>();
  for (const o of orders) {
    for (const g of o.missing) {
      const cell = gapCell(g) ?? `name:${g.seriesName.toLowerCase()}|${(g.number ?? '').toUpperCase()}`;
      named.set(cell, [...(named.get(cell) ?? []), o.name]);
    }
  }
  const rows = [['Series', 'Volume', 'Publisher', 'Issue', 'Own in print', 'Run source', 'Storyline or list']];
  const listed = new Set<string>();
  for (const s of series) {
    for (const m of gaps(s)) {
      const cell = `${s.key}|${m.key}`;
      listed.add(cell);
      rows.push([s.name, s.volumeLabel ?? '', s.publisher ?? '', m.label, m.status === 'print' ? 'yes' : '', s.run.source, (named.get(cell) ?? []).join('; ')]);
    }
  }
  for (const o of orders) {
    for (const g of o.missing) {
      const cell = gapCell(g) ?? `name:${g.seriesName.toLowerCase()}|${(g.number ?? '').toUpperCase()}`;
      if (listed.has(cell)) continue;
      listed.add(cell);
      const s = g.seriesKey ? library.seriesByKey.get(g.seriesKey) : undefined;
      rows.push([g.seriesName, s?.volumeLabel ?? '', s?.publisher ?? '', g.number ?? '', '', o.kind === 'storyline' ? 'storyline' : 'reading list', (named.get(cell) ?? []).join('; ')]);
    }
  }
  return toCsv(rows);
}

export function GapsView() {
  const library = useStore((s) => s.library);
  const all = library.series;
  const gapStart = useStore((s) => s.state.settings.gapStart);
  const setSettings = useStore((s) => s.setSettings);
  const [sort, setSort] = useRemembered<SortKey>('gaps.sort', 'complete');
  const [filter, setFilter] = useRemembered<FilterKey>('gaps.filter', 'all');
  const [skipPrint, setSkipPrint] = useRemembered('gaps.skipPrint', false);
  const gaps: Gaps = useMemo(() => (skipPrint ? (s: Series) => s.run.wanted : (s: Series) => s.run.missing), [skipPrint]);
  const SORTS = useMemo(() => sorts(gaps), [gaps]);
  const FILTERS = useMemo(() => filters(gaps), [gaps]);

  const withGaps = useMemo(() => all.filter((s) => gaps(s).length > 0), [all, gaps]);
  const shown = useMemo(
    () => withGaps.filter(FILTERS[filter].test).sort((a, b) => SORTS[sort].fn(a, b) || naturalCompare(a.name, b.name)),
    [withGaps, filter, sort, FILTERS, SORTS],
  );
  const orders = useMemo(() => orderGaps(library, skipPrint), [library, skipPrint]);
  const complete = all.filter((s) => s.run.complete && s.run.expectedCount > 1).length;
  const missingTotal = shown.reduce((n, s) => n + gaps(s).length, 0);
  const printTotal = all.reduce((n, s) => n + s.run.printOnly.length, 0);

  const download = () => saveBlob(new Blob([csv(shown, gaps, orders, library)], { type: 'text/csv' }), 'longbox-missing-issues.csv');

  return (
    <div className="page">
      <PageHeader title="Gaps">
        {shown.length || orders.length ? (
          <>
            <button
              type="button"
              className="button"
              onClick={() => {
                void navigator.clipboard?.writeText(wantList(shown, gaps, orders));
                toast(`Want list copied: ${plural(missingTotal + orders.reduce((n, o) => n + o.missing.length, 0), 'issue')}`);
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
                  {s.run.wanted.length ? (
                    <span className="gap-shop">
                      <a className="text-link" href={shopIssueUrl(s.name, null)} target="_blank" rel="noopener noreferrer">
                        Shop at {SHOP_NAME}
                      </a>
                      {' · '}
                      <a className="text-link" href={shopCollectedUrl(s.name)} target="_blank" rel="noopener noreferrer">
                        collected editions
                      </a>
                    </span>
                  ) : null}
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

      {orders.length ? (
        <section className="gap-orders" aria-labelledby="gap-orders-title">
          <div className="section-head">
            <h2 id="gap-orders-title">Storylines and reading lists</h2>
            <span className="muted">{plural(orders.reduce((n, o) => n + o.missing.length, 0), 'issue')} to find</span>
          </div>
          <ol className="gap-list">
            {orders.map((o) => (
              <li key={o.key} className="gap-row">
                <div className="gap-title">
                  <a href={o.href}>{o.name}</a>
                  <span className="muted">{o.kind === 'storyline' ? 'Storyline' : 'Reading list'}</span>
                </div>
                <div className="gap-strip">
                  <span className="storyline-bar" aria-hidden="true">
                    <span style={{ width: `${Math.round((o.owned / Math.max(1, o.total)) * 100)}%` }} />
                  </span>
                </div>
                <div className="gap-count">
                  <strong>{o.owned.toLocaleString()}</strong>
                  <span className="muted"> of {o.total.toLocaleString()}</span>
                </div>
                <p className="gap-missing">
                  <span className="is-wanted">
                    Wanted {o.missing.slice(0, 8).map(gapLabel).join(', ')}
                    {o.missing.length > 8 ? ` and ${o.missing.length - 8} more` : ''}
                  </span>
                </p>
                <button
                  type="button"
                  className="icon-button gap-copy"
                  aria-label={`Copy missing issues of ${o.name}`}
                  onClick={() => {
                    void navigator.clipboard?.writeText(wantList([], gaps, [o]));
                    toast('Copied');
                  }}
                >
                  <Icon name="copy" size={18} />
                </button>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}
