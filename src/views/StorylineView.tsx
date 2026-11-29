import { useEffect, useMemo, useState } from 'react';
import { Expandable } from '../components/About';
import { Icon } from '../components/Icon';
import { Menu, type MenuItem } from '../components/Menu';
import { useOffline } from '../components/OfflineControls';
import { OrderList } from '../components/OrderList';
import { EmptyState } from '../components/Shell';
import { SubjectNotes } from '../components/SubjectNotes';
import { toast } from '../components/Toast';
import { issueLabel, plural } from '../lib/format';
import { entryKey, gapLabel, listItemsFrom, type ComicEntry, type StorylineGap } from '../lib/library';
import { moveKey } from '../lib/lists';
import { navigate, openReader, type ReaderContext } from '../router';
import { useStore } from '../store/store';
import { storylineProgress, storylineYears } from './StorylinesView';

/** ComicVine storylines this session already went to fetch, so a failure isn't retried in a loop. */
const fetchedOnce = new Set<number>();

export function StorylineView({ storylineKey }: { storylineKey: string }) {
  const st = useStore((s) => s.library.storylinesByKey.get(storylineKey));
  const cvKey = useStore((s) => s.state.settings.comicvineKey);
  const cvId = /^cv-(\d+)$/.exec(storylineKey) ? parseInt(storylineKey.slice(3), 10) : null;
  const arc = useStore((s) => (cvId ? s.meta.arcs?.[String(cvId)] : undefined));
  const addStoryline = useStore((s) => s.addStoryline);
  const setStorylineHidden = useStore((s) => s.setStorylineHidden);
  const setStorylineOrder = useStore((s) => s.setStorylineOrder);
  const createList = useStore((s) => s.createList);
  const [status, setStatus] = useState<{ loading: boolean; error: string | null }>({ loading: false, error: null });
  const [editing, setEditing] = useState(false);
  const files = useMemo(() => (st ? st.entries.flatMap((e) => (e.kind === 'comic' ? [e.comic.file] : [])) : []), [st]);
  const offline = useOffline({ key: `storyline:${storylineKey}`, label: st?.name ?? 'Storyline' }, files);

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

  const context: ReaderContext = { kind: 'storyline', key: st.key };
  const yours = st.entries.filter((e): e is ComicEntry => e.kind === 'comic').map((e) => e.comic);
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
  if (offline.item) menu.push(offline.item);
  menu.push({
    label: 'Save as a reading list',
    icon: 'list',
    onSelect: () => {
      const id = createList(st.name, listItemsFrom(st.entries, useStore.getState().library.seriesByKey));
      toast(`Saved ${st.name} as a reading list`);
      navigate({ name: 'listDetail', id });
    },
  });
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
          {offline.line ? <p className="offline-line">{offline.line}</p> : null}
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
              <button type="button" className="button button-primary" onClick={() => openReader(current.id, undefined, context)}>
                <Icon name="play" size={18} />
                {current.status === 'reading' ? 'Continue' : yours.some((c) => c.status === 'read') ? 'Read next' : 'Start reading'}: {current.seriesName} {issueLabel(current)}
              </button>
            ) : yours.length ? (
              <button type="button" className="button button-primary" onClick={() => openReader(yours[0].id, undefined, context)}>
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
          {st.entries.length > 1 ? (
            <span className="section-tools">
              {editing && st.ordered ? (
                <button
                  type="button"
                  className="button button-small button-quiet"
                  onClick={() => {
                    setStorylineOrder(st.key, null);
                    toast(st.complete ? 'Back to ComicVine’s order' : 'Back to the usual order');
                  }}
                >
                  {st.complete ? 'Use ComicVine’s order' : 'Use the usual order'}
                </button>
              ) : null}
              <button type="button" className={`button button-small${editing ? ' button-primary' : ''}`} onClick={() => setEditing(!editing)} aria-pressed={editing}>
                {editing ? 'Done' : 'Change order'}
              </button>
            </span>
          ) : null}
        </div>
        {editing ? <p className="order-hint">Drag an issue by its handle, or use its arrows. The order is saved as you go and reaches your other devices.</p> : null}
        <OrderList
          entries={st.entries}
          context={context}
          editing={editing}
          onMove={(key, to) =>
            setStorylineOrder(
              st.key,
              moveKey(st.entries.map(entryKey), key, to),
            )
          }
        />
        {st.ordered && !editing ? <p className="muted">In the order you set.</p> : null}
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
      <SubjectNotes subject={{ kind: 'storyline', key: st.key, name: st.name }} />
    </div>
  );
}
