/** New issues: what the series you follow put out in the last few weeks and what's due next, from ComicVine. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CvImage } from '../components/Cover';
import { IssueTile } from '../components/IssueTile';
import { EmptyState, PageHeader } from '../components/Shell';
import { toast } from '../components/Toast';
import { cvImageUrl, type CvRelease } from '../lib/comicvine';
import { plural } from '../lib/format';
import {
  cachedReleases,
  followedSeries,
  loadReleases,
  localDay,
  releaseWeeks,
  shortDay,
  suggestedSeries,
  WEEKS_AHEAD,
  WEEKS_BACK,
  type ReleaseRow,
} from '../lib/newIssues';
import { routeHref } from '../router';
import { useStore } from '../store/store';

const STATUS_TEXT: Record<ReleaseRow['status'], string> = {
  read: 'Read',
  have: 'In your library',
  print: 'Print copy',
  missing: 'Not in your library',
  upcoming: 'Coming',
};

function ReleaseSlot({ row }: { row: ReleaseRow }) {
  const r = row.release;
  const seriesHref = row.series ? routeHref({ name: 'seriesDetail', key: row.series.key }) : null;
  const status = row.status === 'upcoming' ? `On sale ${shortDay(r.storeDate)}` : STATUS_TEXT[row.status];
  return (
    <div className={`issue is-missing${row.status === 'print' ? ' is-print' : ''}`}>
      <a className={`missing-slot${r.image ? ' has-cover' : ''}`} href={seriesHref ?? '#'} aria-label={`${row.label}, ${status}`}>
        {r.image ? <CvImage src={cvImageUrl(r.image)} /> : null}
        <span className="missing-num">{r.number ? `#${r.number}` : row.label}</span>{' '}
        <span className="missing-label">{row.status === 'upcoming' ? shortDay(r.storeDate) : 'New'}</span>
      </a>
      <div className="issue-caption">
        <div className="issue-text">
          {seriesHref ? (
            <a className="issue-series" href={seriesHref}>
              {row.series!.name}
            </a>
          ) : (
            <span className="issue-series">{r.volumeName}</span>
          )}
          <span className="issue-num">{r.number ? `#${r.number}` : 'One-shot'}</span>
          {r.name ? <span className="issue-title">{r.name}</span> : null}
          <span className={`issue-status${row.status === 'upcoming' ? '' : ' is-unread'}`}>
            {row.status === 'upcoming' ? status : `${status} · ${shortDay(r.storeDate)}`}
          </span>
        </div>
      </div>
    </div>
  );
}

export function NewIssuesView() {
  const library = useStore((s) => s.library);
  const cvKey = useStore((s) => s.state.settings.comicvineKey);
  const setSeriesOverride = useStore((s) => s.setSeriesOverride);
  const followed = useMemo(() => followedSeries(library), [library]);
  const volumeIds = useMemo(() => [...new Set(followed.map((s) => s.cvId!))].sort((a, b) => a - b), [followed]);
  const idsKey = volumeIds.join('|');
  const suggested = useMemo(() => suggestedSeries(library), [library]);
  const [releases, setReleases] = useState<CvRelease[] | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = localDay();

  const load = useCallback(
    async (force: boolean) => {
      if (!cvKey || !volumeIds.length) return;
      setBusy(true);
      setError(null);
      try {
        const got = await loadReleases(cvKey, volumeIds, { force });
        setReleases(got.releases);
        setAt(got.at);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [cvKey, idsKey], // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    let live = true;
    // What this device kept shows at once; ComicVine is asked when it's half a day old.
    void cachedReleases(volumeIds, today).then((c) => {
      if (live && c) {
        setReleases(c.releases);
        setAt(c.at);
      }
      if (live) void load(false);
    });
    return () => {
      live = false;
    };
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const weeks = useMemo(() => (releases ? releaseWeeks(releases, library, today) : []), [releases, library, today]);

  const followAll = () => {
    for (const s of suggested) setSeriesOverride(s.key, { follow: true });
    toast(`Following ${plural(suggested.length, 'series', 'series')}`);
  };

  const suggestion = suggested.length ? (
    <p className="lede">
      <button type="button" className="button" onClick={followAll}>
        Follow {plural(suggested.length, 'series', 'series')} you’ve read in the last 3 months
      </button>
    </p>
  ) : null;

  if (!cvKey) {
    return (
      <div className="page page-new">
        <PageHeader title="New issues" back={{ href: '#/', label: 'Reading' }} />
        <EmptyState title="New issues come from ComicVine">
          <p>
            Add your ComicVine API key in <a href="#/settings">Settings</a>, match your series on ComicVine, then follow the ones you’re keeping up with.
          </p>
        </EmptyState>
      </div>
    );
  }

  if (!followed.length) {
    return (
      <div className="page page-new">
        <PageHeader title="New issues" back={{ href: '#/', label: 'Reading' }} />
        <EmptyState title="You’re not following any series yet">
          <p>
            Follow a series from its page (it needs a ComicVine match), and its new issues show up here each week, with the ones you don’t have yet picked out.
          </p>
          {suggestion}
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="page page-new">
      <PageHeader title="New issues" back={{ href: '#/', label: 'Reading' }}>
        <button type="button" className="button" disabled={busy} onClick={() => void load(true)}>
          {busy ? 'Checking' : 'Check again'}
        </button>
      </PageHeader>
      <p className="lede">
        From the {plural(followed.length, 'series', 'series')} you follow, {WEEKS_BACK} weeks back and {WEEKS_AHEAD} ahead, as ComicVine lists them
        {at ? `. Checked ${new Date(at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}.
      </p>
      {error ? <p className="form-error">{error}</p> : null}
      {releases && !weeks.length ? (
        <EmptyState title="Nothing new">
          <p>ComicVine lists no issues for your series in these weeks. Series that have ended, or that ComicVine hasn’t caught up with, stay quiet here.</p>
        </EmptyState>
      ) : null}
      {!releases && busy ? <p className="muted">Asking ComicVine…</p> : null}
      {weeks.map((w) => (
        <section key={w.start} className="shelf new-week" aria-label={w.label}>
          <div className="section-head">
            <h2>{w.label}</h2>
            <span className="muted">
              {plural(w.rows.length, 'issue')}
              {w.upcoming ? '' : `, ${w.rows.filter((r) => r.status === 'missing').length} you don’t have`}
            </span>
          </div>
          <div className="issue-grid">
            {w.rows.map((row) =>
              row.comic ? <IssueTile key={row.release.id} comic={row.comic} showSeries /> : <ReleaseSlot key={row.release.id} row={row} />,
            )}
          </div>
        </section>
      ))}
      {suggestion}
    </div>
  );
}
