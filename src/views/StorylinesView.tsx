import { useMemo, useState } from 'react';
import { AddStorylineDialog } from '../components/AddStorylineDialog';
import { Cover } from '../components/Cover';
import { Icon } from '../components/Icon';
import { EmptyState, PageHeader } from '../components/Shell';
import { issueLabel, plural } from '../lib/format';
import type { ComicEntry, Storyline } from '../lib/library';
import { openReader, routeHref } from '../router';
import { suggestStorylines, type StorylineSuggestion } from '../lib/suggestStorylines';
import { toast } from '../components/Toast';
import { useStore } from '../store/store';
import { useRemembered } from '../hooks/useRemembered';

type Show = 'all' | 'missing' | 'unread';

/** Switches between storylines and reading lists: two kinds of reading order across series. */
export function ReadingOrderTabs({ current }: { current: 'storylines' | 'lists' }) {
  return (
    <nav className="page-tabs" aria-label="Reading orders">
      <a href="#/storylines" aria-current={current === 'storylines' ? 'page' : undefined}>
        Storylines
      </a>
      <a href="#/lists" aria-current={current === 'lists' ? 'page' : undefined}>
        Reading lists
      </a>
    </nav>
  );
}

export function storylineYears(st: Storyline): string | null {
  if (!st.years) return null;
  const [a, b] = st.years;
  return a === b ? String(a) : `${a}–${b}`;
}

/** "9 of 12 on hand, 4 read" */
export function storylineProgress(st: Storyline): string {
  const have = st.total != null ? `${st.owned.toLocaleString()} of ${plural(st.total, 'issue')} on hand` : `${plural(st.owned, 'issue')} of yours`;
  return st.owned ? `${have}, ${st.read.toLocaleString()} read` : have;
}

function StorylineCard({ storyline: st }: { storyline: Storyline }) {
  const covers = st.entries
    .filter((e): e is ComicEntry => e.kind === 'comic')
    .slice(0, 3)
    .map((e) => e.comic);
  const share = st.total ? st.owned / st.total : st.owned ? 1 : 0;
  return (
    <li>
      <a className="storyline-card" href={routeHref({ name: 'storylineDetail', key: st.key })}>
        <span className={`storyline-covers n-${Math.max(1, covers.length)}`} aria-hidden="true">
          {covers.length ? (
            covers.map((c) => (
              <span key={c.id} className="storyline-cover">
                <Cover file={c.file} title={c.seriesName} number={issueLabel(c)} fallback={c.cvCover} prefer={c.preferCvCover} />
              </span>
            ))
          ) : st.image ? (
            <span className="storyline-cover">
              <img src={st.image} alt="" loading="lazy" referrerPolicy="no-referrer" />
            </span>
          ) : (
            <span className="storyline-cover storyline-cover-blank">
              <Icon name="storyline" size={28} />
            </span>
          )}
        </span>
        <span className="storyline-card-body">
          <strong className="storyline-card-title">{st.name}</strong>
          <span className="storyline-card-meta">
            {[st.publisher, storylineYears(st), st.seriesCount > 1 ? `${st.seriesCount} series` : null].filter(Boolean).join(' · ')}
          </span>
          <span className="storyline-card-progress">{storylineProgress(st)}</span>
          {st.total ? (
            <span className="storyline-bar" aria-hidden="true">
              <span style={{ width: `${Math.round(share * 100)}%` }} />
            </span>
          ) : null}
          <span className="storyline-source">{st.sources.includes('tags') ? 'From your files’ tags' : st.complete ? 'From ComicVine' : 'Found in your issues on ComicVine'}</span>
        </span>
      </a>
    </li>
  );
}

const SUGGESTION_LABEL: Record<StorylineSuggestion['kind'], string> = {
  continue: 'Pick up',
  ready: 'Ready to read',
  add: 'Fill in',
  tagged: 'Read together',
};

function SuggestedStorylines({ suggestions }: { suggestions: StorylineSuggestion[] }) {
  const addStoryline = useStore((s) => s.addStoryline);
  const cvKey = useStore((s) => s.state.settings.comicvineKey);
  const [adding, setAdding] = useState<number | null>(null);
  if (!suggestions.length) return null;
  return (
    <section className="storyline-suggestions" aria-labelledby="storyline-suggestions-title">
      <div className="section-head">
        <h2 id="storyline-suggestions-title">Suggested for you</h2>
      </div>
      <ul className="suggestion-list">
        {suggestions.map(({ storyline: st, kind, reason, next }) => (
          <li key={st.key} className="suggestion">
            <span className="suggestion-kind">{SUGGESTION_LABEL[kind]}</span>
            <a className="suggestion-title" href={routeHref({ name: 'storylineDetail', key: st.key })}>
              {st.name}
            </a>
            <span className="muted">{reason}</span>
            <span className="button-row">
              {next ? (
                <button type="button" className="button button-small" onClick={() => openReader(next.comic.id)}>
                  <Icon name="play" size={16} /> Read {issueLabel(next.comic) ? `${next.comic.seriesName} ${issueLabel(next.comic)}` : next.comic.seriesName}
                </button>
              ) : null}
              {kind === 'add' && st.cvId != null && cvKey ? (
                <button
                  type="button"
                  className="button button-small"
                  disabled={adding === st.cvId}
                  onClick={() => {
                    setAdding(st.cvId);
                    addStoryline(st.cvId!).then(
                      (arc) => toast(`Added ${arc.name}: ${plural(arc.issues.length, 'issue')} in reading order`),
                      (err) => toast((err as Error).message, 'error'),
                    ).finally(() => setAdding(null));
                  }}
                >
                  <Icon name="plus" size={16} /> {adding === st.cvId ? 'Adding' : 'Add the whole storyline'}
                </button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function StorylinesView() {
  const storylines = useStore((s) => s.library.storylines);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useRemembered('storylines.q', '');
  const [show, setShow] = useRemembered<Show>('storylines.show', 'all');
  const suggestions = useMemo(() => suggestStorylines(storylines), [storylines]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return storylines.filter((st) => {
      if (needle && !st.name.toLowerCase().includes(needle)) return false;
      if (show === 'missing') return st.total != null && st.owned < st.total;
      if (show === 'unread') return st.read < st.owned;
      return true;
    });
  }, [storylines, q, show]);

  return (
    <div className="page">
      <PageHeader
        title={
          <>
            Storylines {storylines.length ? <span className="count-pill">{storylines.length.toLocaleString()}</span> : null}
          </>
        }
      >
        <button type="button" className="button" onClick={() => setAdding(true)}>
          <Icon name="plus" size={18} />
          Add a storyline
        </button>
      </PageHeader>
      <ReadingOrderTabs current="storylines" />
      {!storylines.length ? (
        <EmptyState title="No storylines yet">
          <p>A storyline gathers a crossover or story arc from every series it runs through, in reading order, and shows the issues you don’t have.</p>
          <p>
            Add one from ComicVine (Secret Wars, Crisis on Infinite Earths, Evolutionary War). Storylines also turn up on their own when you look up a
            matched series’ issues on ComicVine, or when your files carry StoryArc tags.
          </p>
          <button type="button" className="button button-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" size={18} />
            Add a storyline
          </button>
        </EmptyState>
      ) : (
        <>
          <SuggestedStorylines suggestions={suggestions} />
          <div className="toolbar">
            <div className="segmented" role="radiogroup" aria-label="Show">
              {(
                [
                  ['all', 'All'],
                  ['missing', 'Missing issues'],
                  ['unread', 'Unread'],
                ] as Array<[Show, string]>
              ).map(([k, label]) => (
                <button key={k} type="button" role="radio" aria-checked={show === k} className={show === k ? 'is-on' : ''} onClick={() => setShow(k)}>
                  {label}
                </button>
              ))}
            </div>
            <input className="input input-filter" type="search" placeholder="Find a storyline" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a storyline" />
          </div>
          {shown.length ? (
            <ul className="storyline-list">
              {shown.map((st) => (
                <StorylineCard key={st.key} storyline={st} />
              ))}
            </ul>
          ) : (
            <p className="muted">None match.</p>
          )}
        </>
      )}
      {adding ? <AddStorylineDialog onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
