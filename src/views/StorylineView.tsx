import { useEffect, useState } from 'react';
import { Expandable } from '../components/About';
import { Cover, CvImage } from '../components/Cover';
import { Icon } from '../components/Icon';
import { openIssueSheet } from '../components/IssueSheet';
import { statusText } from '../components/IssueTile';
import { Menu, type MenuItem } from '../components/Menu';
import { EmptyState } from '../components/Shell';
import { toast } from '../components/Toast';
import { coverDate, issueLabel, plural } from '../lib/format';
import { issueKey } from '../lib/gaps';
import { gapLabel, type Comic, type StorylineGap } from '../lib/library';
import { normalizeIssueNumber } from '../lib/parseFilename';
import { openReader, routeHref } from '../router';
import { useStore } from '../store/store';
import { storylineProgress, storylineYears } from './StorylinesView';

/** ComicVine storylines this session already went to fetch, so a failure isn't retried in a loop. */
const fetchedOnce = new Set<number>();

function gapDate(g: StorylineGap): string | null {
  if (!g.coverDate) return null;
  const [y, m] = g.coverDate.split('-').map((x) => parseInt(x, 10));
  return coverDate({ year: Number.isFinite(y) ? y : null, month: Number.isFinite(m) ? m : null });
}

function ComicRow({ n, comic }: { n: number; comic: Comic }) {
  const verb = comic.status === 'reading' ? 'Continue' : comic.status === 'read' ? 'Read again' : 'Read';
  return (
    <li className={`order-row status-${comic.status}`}>
      <span className="order-num" aria-hidden="true">
        {n}
      </span>
      <button type="button" className="order-cover" onClick={() => openReader(comic.id)} aria-label={`${verb} ${comic.label}`}>
        <Cover file={comic.file} title={comic.seriesName} number={issueLabel(comic)} fallback={comic.cvCover} />
      </button>
      <span className="order-body">
        <a className="order-title" href={routeHref({ name: 'seriesDetail', key: comic.seriesKey })}>
          {comic.seriesName} <span className="order-num-label">{issueLabel(comic)}</span>
        </a>
        {comic.title ? <span className="order-story">{comic.title}</span> : null}
        <span className="order-meta">{[coverDate(comic), statusText(comic)].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="order-actions">
        <button type="button" className="button button-small" onClick={() => openReader(comic.id)}>
          {verb}
        </button>
        <button type="button" className="icon-button" aria-label={`Details for ${comic.label}`} onClick={() => openIssueSheet({ kind: 'comic', id: comic.id })}>
          <Icon name="more" size={20} strokeWidth={3} />
        </button>
      </span>
    </li>
  );
}

function GapRow({ n, gap }: { n: number; gap: StorylineGap }) {
  const series = useStore((s) => (gap.seriesKey ? s.library.seriesByKey.get(gap.seriesKey) : undefined));
  const num = gap.number ? normalizeIssueNumber(gap.number) : null;
  const cellKey = gap.number ? (num ? issueKey(num.number, num.value) : gap.number.toUpperCase()) : null;
  const note = series && cellKey ? series.notes.get(cellKey) : undefined;
  const label = gapLabel(gap);
  return (
    <li className={`order-row is-missing${note?.print ? ' is-print' : ''}`}>
      <span className="order-num" aria-hidden="true">
        {n}
      </span>
      <span className={`order-cover order-cover-missing${gap.image ? ' has-cover' : ''}`} aria-hidden="true">
        {gap.image ? <CvImage src={gap.image} className="order-cv-cover" /> : null}
        <span>{gap.number ?? '?'}</span>
      </span>
      <span className="order-body">
        {series ? (
          <a className="order-title" href={routeHref({ name: 'seriesDetail', key: series.key })}>
            {label}
          </a>
        ) : (
          <span className="order-title">{label}</span>
        )}
        {gap.title ? <span className="order-story">{gap.title}</span> : null}
        <span className="order-meta">
          {gapDate(gap) ? `${gapDate(gap)} · ` : ''}
          <span className={note?.print ? '' : 'is-wanted'}>{note?.print ? 'Print copy only' : 'Not in your Dropbox'}</span>
          {note?.read ? ' · Read' : ''}
        </span>
      </span>
      <span className="order-actions">
        {series && cellKey ? (
          <button
            type="button"
            className="icon-button"
            aria-label={`Options for ${label}`}
            onClick={() => openIssueSheet({ kind: 'gap', seriesKey: series.key, cellKey, label: num?.number ?? gap.number ?? '' })}
          >
            <Icon name="more" size={20} strokeWidth={3} />
          </button>
        ) : null}
      </span>
    </li>
  );
}

export function StorylineView({ storylineKey }: { storylineKey: string }) {
  const st = useStore((s) => s.library.storylinesByKey.get(storylineKey));
  const cvKey = useStore((s) => s.state.settings.comicvineKey);
  const cvId = /^cv-(\d+)$/.exec(storylineKey) ? parseInt(storylineKey.slice(3), 10) : null;
  const arc = useStore((s) => (cvId ? s.meta.arcs?.[String(cvId)] : undefined));
  const addStoryline = useStore((s) => s.addStoryline);
  const setStorylineHidden = useStore((s) => s.setStorylineHidden);
  const [status, setStatus] = useState<{ loading: boolean; error: string | null }>({ loading: false, error: null });

  const fetchWhole = (fresh = false) => {
    if (!cvId) return;
    setStatus({ loading: true, error: null });
    addStoryline(cvId, fresh).then(
      (a) => {
        setStatus({ loading: false, error: null });
        if (fresh) toast(`Updated from ComicVine: ${plural(a.issues.length, 'issue')}`);
      },
      (err) => setStatus({ loading: false, error: (err as Error).message }),
    );
  };

  // A ComicVine storyline known only from issue details (or a link) is fetched whole on the first visit.
  useEffect(() => {
    if (!cvId || !cvKey || arc || fetchedOnce.has(cvId)) return;
    fetchedOnce.add(cvId);
    fetchWhole();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cvId, cvKey, arc]);

  const back = (
    <a className="back-link" href="#/storylines">
      <Icon name="left" size={18} />
      Storylines
    </a>
  );

  if (arc?.hidden) {
    return (
      <div className="page">
        {back}
        <EmptyState title={`${arc.name} is off your storylines`}>
          <button type="button" className="button" onClick={() => setStorylineHidden(arc.id, false)}>
            Put it back
          </button>
        </EmptyState>
      </div>
    );
  }

  if (!st) {
    return (
      <div className="page">
        {back}
        {status.loading ? (
          <EmptyState title="Getting the storyline from ComicVine…" />
        ) : (
          <EmptyState title={status.error ? 'Couldn’t get that storyline' : 'No storyline by that name'}>
            {status.error ? <p>{status.error}</p> : null}
            {cvId && !cvKey ? <p>Storylines come from ComicVine. Add your ComicVine key in Settings to see this one.</p> : null}
            {cvId && cvKey && status.error ? (
              <button type="button" className="button" onClick={() => fetchWhole()}>
                Try again
              </button>
            ) : null}
          </EmptyState>
        )}
      </div>
    );
  }

  const yours = st.entries.filter((e): e is { kind: 'comic'; comic: Comic } => e.kind === 'comic').map((e) => e.comic);
  const missing = st.entries.filter((e): e is StorylineGap => e.kind === 'missing');
  const current = yours.find((c) => c.status === 'reading') ?? yours.find((c) => c.status !== 'read') ?? null;
  const menu: MenuItem[] = [];
  if (cvId && cvKey) {
    menu.push(
      st.complete
        ? { label: 'Refresh from ComicVine', icon: 'sync', onSelect: () => fetchWhole(true) }
        : { label: 'Get the whole storyline from ComicVine', icon: 'storyline', onSelect: () => fetchWhole() },
    );
  }
  if (arc) {
    menu.push({
      label: 'Take off my storylines',
      icon: 'trash',
      onSelect: () => {
        setStorylineHidden(arc.id, true);
        toast(`${arc.name} taken off your storylines`, 'info', { label: 'Undo', run: () => setStorylineHidden(arc.id, false) });
      },
    });
  }
  if (st.url) menu.push({ label: 'Open on ComicVine', icon: 'external', onSelect: () => window.open(st.url!, '_blank', 'noopener') });

  return (
    <div className="page page-storyline">
      {back}
      <header className="index-card storyline-head">
        <div className="index-card-top">
          <h1 className="series-title">{st.name}</h1>
          <span className="filed">Storyline</span>
        </div>
        <div className="storyline-head-body">
          <p className="storyline-facts">
            {[st.publisher, storylineYears(st), st.seriesCount ? plural(st.seriesCount, 'series', 'series') : null].filter(Boolean).join(' · ')}
          </p>
          <p className="storyline-progress">{storylineProgress(st)}</p>
          {st.total ? (
            <span className="storyline-bar is-large" aria-hidden="true">
              <span style={{ width: `${Math.round((st.owned / st.total) * 100)}%` }} />
            </span>
          ) : null}
          {st.deck ? <p className="about-deck">{st.deck}</p> : null}
          {st.description ? <Expandable text={st.description} source="comicvine" url={st.url} limit={420} /> : null}
          {!st.complete && st.sources.includes('tags') ? (
            <p className="muted">These are your issues that carry this StoryArc tag. Add the storyline from ComicVine to see every issue in it, yours or not.</p>
          ) : null}
          {status.loading ? <p className="muted">Getting the whole storyline from ComicVine…</p> : null}
          {status.error ? <p className="field-error">{status.error}</p> : null}
          <div className="series-actions">
            {current ? (
              <button type="button" className="button button-primary" onClick={() => openReader(current.id)}>
                <Icon name="play" size={18} />
                {current.status === 'reading' ? 'Continue' : yours.some((c) => c.status === 'read') ? 'Read next' : 'Start reading'}: {current.seriesName} {issueLabel(current)}
              </button>
            ) : yours.length ? (
              <button type="button" className="button button-primary" onClick={() => openReader(yours[0].id)}>
                <Icon name="play" size={18} />
                Read again
              </button>
            ) : null}
            {missing.length ? (
              <button
                type="button"
                className="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(`${st.name}: ${missing.map(gapLabel).join(', ')}`);
                  toast('Want list copied');
                }}
              >
                <Icon name="copy" size={18} />
                Copy want list
              </button>
            ) : null}
            {menu.length ? <Menu label="More storyline options" items={menu} /> : null}
          </div>
        </div>
      </header>

      <section className="storyline-order-panel" aria-label="Reading order">
        <div className="section-head">
          <h2>Reading order</h2>
          <span className="muted">
            {missing.length ? `${plural(missing.length, 'issue')} not in your Dropbox` : st.complete ? 'You have every issue' : ''}
          </span>
        </div>
        <ol className="storyline-order">
          {st.entries.map((e, i) => (e.kind === 'comic' ? <ComicRow key={e.comic.id} n={i + 1} comic={e.comic} /> : <GapRow key={e.id} n={i + 1} gap={e} />))}
        </ol>
        {st.complete ? (
          <p className="cv-credit">
            Reading order and covers of issues you don’t have come from{' '}
            <a className="text-link" href={st.url ?? 'https://comicvine.gamespot.com/'} target="_blank" rel="noopener noreferrer">
              ComicVine
            </a>
            .
          </p>
        ) : null}
      </section>
    </div>
  );
}
