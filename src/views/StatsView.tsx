/** Reading stats (F9): what you've read in Longbox, all time or a year at a time. */
import { useId, useMemo, useState } from 'react';
import { BarChart, type BarPoint } from '../components/BarChart';
import { Stars } from '../components/Collection';
import { Cover } from '../components/Cover';
import { openIssueSheet } from '../components/IssueSheet';
import { EmptyState, PageHeader } from '../components/Shell';
import { issueLabel, plural } from '../lib/format';
import { readingStats, type Finish, type MonthCount, type Ranked, type ReadingStats, type StatsRange } from '../lib/stats';
import { routeHref, type Route } from '../router';
import { useStore } from '../store/store';

const monthLong = (m: Pick<MonthCount, 'year' | 'month'>) => new Date(m.year, m.month - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const monthShort = (m: Pick<MonthCount, 'year' | 'month'>) => new Date(m.year, m.month - 1, 1).toLocaleDateString(undefined, { month: 'short' });

function dateOf(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

const dayLong = (key: string) => dateOf(key).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const dayShort = (key: string) => dateOf(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const dateLong = (at: number) => new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

function Tile({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div className="stat-tile">
      <dt>{label}</dt>
      <dd className="stat-tile-value">{value.toLocaleString()}</dd>
      {note ? <dd className="stat-tile-note">{note}</dd> : null}
    </div>
  );
}

function MonthsChart({ s }: { s: ReadingStats }) {
  const points: BarPoint[] = s.months.map((m, i) => ({
    key: m.key,
    value: m.issues,
    axis: monthShort(m),
    // The year under January, and under the first month unless January is next to it.
    axis2: s.range === 'all' && (m.month === 1 || (i === 0 && m.month !== 12)) ? String(m.year) : undefined,
    label: monthLong(m),
    detail: m.pages ? `${plural(m.pages, 'page')} read` : undefined,
  }));
  const total = s.months.reduce((n, m) => n + m.issues, 0);
  const peak = s.months.reduce<MonthCount | null>((best, m) => (m.issues > 0 && (!best || m.issues >= best.issues) ? m : best), null);
  const first = s.months[0];
  const last = s.months[s.months.length - 1];
  const summary = `Issues read each month, ${monthLong(first)} to ${monthLong(last)}: ${plural(total, 'issue')}${peak ? `, most in ${monthLong(peak)} (${peak.issues})` : ''}.`;
  return <BarChart title="Issues by month" points={points} unit={['issue', 'issues']} summary={summary} table={['Month', 'Issues read']} />;
}

function DaysChart({ s }: { s: ReadingStats }) {
  const days = s.recent!;
  const points: BarPoint[] = days.map((d, i) => ({
    key: d.key,
    value: d.pages,
    // A label a week apart, counting back from today.
    axis: (days.length - 1 - i) % 7 === 0 ? (i === days.length - 1 ? 'Today' : dayShort(d.key)) : undefined,
    label: dayLong(d.key),
    detail: d.issues ? `${plural(d.issues, 'issue')} finished` : undefined,
  }));
  const total = days.reduce((n, d) => n + d.pages, 0);
  const peak = days.reduce<(typeof days)[number] | null>((best, d) => (d.pages > 0 && (!best || d.pages >= best.pages) ? d : best), null);
  const summary = `Pages read each day for the last 30 days: ${plural(total, 'page')}${peak ? `, most on ${dayLong(peak.key)} (${peak.pages})` : ''}.`;
  return <BarChart title="Pages, the last 30 days" points={points} unit={['page', 'pages']} summary={summary} table={['Day', 'Pages read']} className="bar-chart-days" />;
}

function Highlight({ kicker, finish, rated = false }: { kicker: string; finish: Finish; rated?: boolean }) {
  const c = finish.comic;
  const label = issueLabel(c);
  return (
    <li className="stats-highlight">
      <button type="button" className="stats-highlight-open" onClick={() => openIssueSheet({ kind: 'comic', id: c.id })}>
        <span className="stats-highlight-cover">
          <Cover file={c.file} title={c.seriesName} number={label} fallback={c.cvCover} prefer={c.preferCvCover} />
        </span>
        <span className="stats-highlight-text">
          <span className="kicker">{kicker}</span>
          <span className="stats-highlight-title">
            {c.seriesName} {label}
          </span>
          {rated && c.rating ? <Stars value={c.rating} /> : null}
          <span className="muted">Finished {dateLong(finish.at)}</span>
        </span>
      </button>
    </li>
  );
}

function TopList({ title, items, route }: { title: string; items: Ranked[]; route: (key: string) => Route }) {
  const id = useId();
  if (!items.length) return null;
  const most = items[0].count;
  return (
    <section className="stats-top" aria-labelledby={id}>
      <h3 id={id} className="kicker">
        {title}
      </h3>
      <ol role="list">
        {items.map((r) => (
          <li key={r.key}>
            <a href={routeHref(route(r.key))}>{r.name}</a>
            <span className="stats-top-count">{plural(r.count, 'issue')}</span>
            <span className="meter" aria-hidden="true">
              <span style={{ width: `${(r.count / most) * 100}%` }} />
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function StatsView() {
  const library = useStore((s) => s.library);
  const days = useStore((s) => s.state.days);
  const [range, setRange] = useState<StatsRange>('all');
  const input = useMemo(() => ({ comics: library.comics, days, creators: library.creators, characters: library.characters }), [library, days]);
  const all = useMemo(() => readingStats(input, 'all'), [input]);
  const s = useMemo(() => (range === 'all' || !all.years.includes(range) ? all : readingStats(input, range)), [input, all, range]);
  const thisYear = new Date().getFullYear();
  const current = s.range === 'all' || s.range === thisYear;

  if (!all.issues && !all.daysRead) {
    return (
      <div className="page page-stats">
        <PageHeader title="Reading stats" back={{ href: '#/', label: 'Reading' }} />
        <EmptyState title="Nothing read yet">
          <p>Finish an issue in the reader and what you read starts adding up here, from every device you read on.</p>
          {all.marked ? <p className="muted">{plural(all.marked, 'issue')} marked read from a menu aren’t counted here.</p> : null}
        </EmptyState>
      </div>
    );
  }

  const logStart = s.logSince ? dateLong(dateOf(s.logSince).getTime()) : null;
  const year = s.range === 'all' ? null : s.range;
  return (
    <div className="page page-stats">
      <PageHeader title="Reading stats" back={{ href: '#/', label: 'Reading' }}>
        <label className="stats-range">
          <span className="field-label">Show</span>
          <select className="select" value={String(s.range)} onChange={(e) => setRange(e.target.value === 'all' ? 'all' : Number(e.target.value))}>
            <option value="all">All time</option>
            {all.years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
      </PageHeader>
      <p className="stats-lede">
        What you’ve read in Longbox’s reader, on every device.
        {s.marked ? ` ${plural(s.marked, 'issue')} marked read from a menu aren’t counted.` : ''}
        {s.pagesBeforeLog && logStart ? ` Before ${logStart}, pages count each finished issue whole.` : ''}
      </p>

      <dl className="stat-tiles">
        <Tile label="Issues read" value={s.issues} />
        <Tile label="Pages read" value={s.pages} />
        <Tile label="Series" value={s.series} />
        <Tile label="Days reading" value={s.daysRead} />
        {current ? (
          <Tile label="Day streak" value={s.streak.current} note={`Longest ${plural(s.streak.longest, 'day')}`} />
        ) : (
          <Tile label="Longest streak" value={s.streak.longest} note={s.streak.longest === 1 ? 'day' : 'days in a row'} />
        )}
      </dl>

      <div className="stats-charts">
        <MonthsChart s={s} />
        {s.recent ? <DaysChart s={s} /> : null}
      </div>

      {s.first || s.busiestMonth ? (
        <section className="stats-section" aria-labelledby="stats-highlights">
          <div className="section-head">
            <h2 id="stats-highlights">{year ? `${year} in review` : 'Highlights'}</h2>
          </div>
          <ul className="stats-highlights" role="list">
            {s.first ? <Highlight kicker={year ? `First of ${year}` : 'First read'} finish={s.first} /> : null}
            {s.last && s.last !== s.first ? <Highlight kicker={year && year !== thisYear ? `Last of ${year}` : 'Latest'} finish={s.last} /> : null}
            {s.favorite ? <Highlight kicker="Favorite" finish={s.favorite} rated /> : null}
            {s.busiestMonth ? (
              <li className="stats-highlight stats-highlight-plain">
                <span className="kicker">Busiest month</span>
                <span className="stats-highlight-title">{monthLong(s.busiestMonth)}</span>
                <span className="muted">{plural(s.busiestMonth.issues, 'issue')} read</span>
              </li>
            ) : null}
          </ul>
        </section>
      ) : null}

      {s.topSeries.length ? (
        <section className="stats-section" aria-labelledby="stats-most">
          <div className="section-head">
            <h2 id="stats-most">Most read</h2>
          </div>
          <div className="stats-tops">
            <TopList title="Series" items={s.topSeries} route={(key) => ({ name: 'seriesDetail', key })} />
            <TopList title="Creators" items={s.topCreators} route={(key) => ({ name: 'creatorDetail', key })} />
            <TopList title="Characters" items={s.topCharacters} route={(key) => ({ name: 'characterDetail', key })} />
          </div>
        </section>
      ) : null}
    </div>
  );
}
