import { useMemo } from 'react';
import { NoteItem, useAnnotationIndex, useNotesEnabled } from '../components/Annotations';
import { IssueTile } from '../components/IssueTile';
import { noteMatches } from '../lib/annotations';
import { comicsByNoteKey, describePlace } from '../lib/annotationExport';
import { NoteAbout } from '../components/NoteAbout';
import { SeriesCard } from '../components/SeriesCard';
import { EmptyState, PageHeader } from '../components/Shell';
import { plural } from '../lib/format';
import type { Storyline } from '../lib/library';
import { searchLibrary } from '../lib/search';
import { routeHref } from '../router';
import { useStore } from '../store/store';
import { roleLabel } from './CreatorsView';

function storylineSummary(st: Storyline): string {
  return st.total != null ? `${st.owned} of ${plural(st.total, 'issue')}` : plural(st.owned, 'issue');
}

export function SearchView({ q }: { q: string }) {
  const library = useStore((s) => s.library);
  const hits = useMemo(() => searchLibrary(library, q), [library, q]);
  const notesOn = useNotesEnabled();
  const noteIndex = useAnnotationIndex();
  const noteHits = useMemo(() => {
    if (!notesOn || !noteIndex.all.length) return [];
    const byKey = comicsByNoteKey(library);
    return noteIndex.all
      .map((e) => ({ ...e, info: describePlace(e.note, e.place, library, byKey) }))
      .filter((e) => noteMatches(e.note, e.info.label, q));
  }, [notesOn, noteIndex, library, q]);
  const notes = noteHits.slice(0, 20);
  const series = hits.series.map((k) => library.seriesByKey.get(k)!).filter(Boolean).slice(0, 24);
  const creators = hits.creators.map((k) => library.creatorsByKey.get(k)!).filter(Boolean).slice(0, 30);
  const comics = hits.comics.map((id) => library.byId.get(id)!).filter(Boolean).slice(0, 60);
  const characters = hits.characters.map((k) => library.charactersByKey.get(k)!).filter(Boolean).slice(0, 30);
  const storylines = hits.storylines.map((k) => library.storylinesByKey.get(k)!).filter(Boolean).slice(0, 20);
  const none = !series.length && !creators.length && !comics.length && !characters.length && !storylines.length && !notes.length;
  const found = hits.series.length + hits.creators.length + hits.comics.length + hits.characters.length + hits.storylines.length + noteHits.length;

  return (
    <div className="page">
      <PageHeader title={<>Results for “{q}”</>} />
      {/* Said aloud by screen readers as the results change while you type. */}
      <p className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {found ? `${plural(found, 'result')} for ${q}` : `Nothing found for ${q}`}
      </p>
      {none ? (
        <EmptyState title="Nothing found">
          <p>Search matches series titles, story titles, issue numbers, creators, characters and story arcs{notesOn ? ', and the words in your notes' : ''}.</p>
        </EmptyState>
      ) : null}
      {storylines.length ? (
        <section aria-label="Storylines">
          <div className="section-head">
            <h2>Storylines</h2>
          </div>
          <ul className="chip-list">
            {storylines.map((st) => (
              <li key={st.key}>
                <a className="chip" href={routeHref({ name: 'storylineDetail', key: st.key })}>
                  <strong>{st.name}</strong>
                  <span className="muted">{storylineSummary(st)}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {characters.length ? (
        <section aria-label="Characters">
          <div className="section-head">
            <h2>Characters</h2>
          </div>
          <ul className="chip-list">
            {characters.map((c) => (
              <li key={c.key}>
                <a className="chip" href={routeHref({ name: 'characterDetail', key: c.key })}>
                  <strong>{c.name}</strong>
                  <span className="muted">
                    {c.team ? 'Team, ' : ''}
                    {c.comicIds.length ? plural(c.comicIds.length, 'issue') : `in ${plural(c.series.length, 'series', 'series')}`}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {creators.length ? (
        <section aria-label="Creators">
          <div className="section-head">
            <h2>Creators</h2>
          </div>
          <ul className="chip-list">
            {creators.map((c) => (
              <li key={c.key}>
                <a className="chip" href={routeHref({ name: 'creatorDetail', key: c.key })}>
                  <strong>{c.name}</strong>
                  <span className="muted">
                    {c.roles.map(roleLabel).join(', ')}
                    {c.comicIds.length ? `, ${plural(c.comicIds.length, 'issue')}` : ''}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {series.length ? (
        <section aria-label="Series">
          <div className="section-head">
            <h2>Series</h2>
          </div>
          <div className="series-grid">
            {series.map((s) => (
              <SeriesCard key={s.key} series={s} />
            ))}
          </div>
        </section>
      ) : null}
      {notes.length ? (
        <section aria-label="Notes">
          <div className="section-head">
            <h2>Notes</h2>
            {noteHits.length > notes.length ? (
              <a className="muted" href={routeHref({ name: 'notes' })}>
                Showing {notes.length} of {noteHits.length}. Find the rest on the Notes page
              </a>
            ) : null}
          </div>
          <ul className="note-list note-list-page">
            {notes.map((e) => (
              <NoteItem key={e.id} id={e.id} note={e.note} about={<NoteAbout place={e.info} />} />
            ))}
          </ul>
        </section>
      ) : null}
      {comics.length ? (
        <section aria-label="Issues">
          <div className="section-head">
            <h2>Issues</h2>
            {hits.comics.length > comics.length ? <span className="muted">Showing {comics.length} of {hits.comics.length}</span> : null}
          </div>
          <div className="issue-grid">
            {comics.map((c) => (
              <div className="issue-cell" key={c.id}>
                <IssueTile comic={c} showSeries />
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
