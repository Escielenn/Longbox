/**
 * Every note you've written, newest first, to look through by series, tag or
 * word, and to export (what's shown, as Markdown or JSON, each issue with its
 * citation).
 */
import { useMemo, useState } from 'react';
import { NoteItem, useAnnotationIndex, useNotesEnabled } from '../components/Annotations';
import { openIssueSheet } from '../components/IssueSheet';
import { NoteAbout } from '../components/NoteAbout';
import { NotesImport } from '../components/NotesImport';
import { EmptyState, PageHeader } from '../components/Shell';
import { noteMatches, notePage, noteQuote } from '../lib/annotations';
import { citationGaps, comicsByNoteKey, describePlace, exportEntries, type PlaceInfo } from '../lib/annotationExport';
import { exportNotes, type ExportFormat } from '../components/notesExportRun';
import { linkedTargets, notesAbout } from '../lib/noteLinks';
import { cleanNoteViews, MAX_NOTE_VIEWS, newViewId, suggestViewName, viewFilter } from '../lib/noteViews';
import type { NoteView } from '../lib/types';
import { Icon } from '../components/Icon';
import { toast } from '../components/Toast';
import { STYLE_NAMES } from '../lib/cite';
import { plural } from '../lib/format';
import { naturalCompare } from '../lib/naturalSort';
import { navigate, routeHref } from '../router';
import { useStore } from '../store/store';

type Kind = 'all' | 'issue' | 'page' | 'series' | 'character' | 'quote' | 'run';

const KIND_NAMES: Record<Exclude<Kind, 'all'>, string> = {
  issue: 'notes on issues',
  page: 'notes on pages',
  series: 'notes on series',
  character: 'notes on characters',
  quote: 'with a quotation',
  run: 'notes on runs of issues',
};
type Format = ExportFormat;

/** Open the card of the issue (or the series page) whose details a citation is missing, to fill them in. */
function openPlace(place: PlaceInfo) {
  if (place.kind === 'series') {
    if (place.series) navigate({ name: 'seriesDetail', key: place.series.key });
  } else if (place.comic) openIssueSheet({ kind: 'comic', id: place.comic.id });
  else if (place.series) navigate({ name: 'seriesDetail', key: place.series.key });
}

export function NotesView({ tag }: { tag: string | null }) {
  const on = useNotesEnabled();
  const index = useAnnotationIndex();
  const library = useStore((s) => s.library);
  const [q, setQ] = useState('');
  const [seriesKey, setSeriesKey] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const [subject, setSubject] = useState('');
  const [busy, setBusy] = useState<Format | null>(null);
  const views = cleanNoteViews(useStore((s) => s.state.settings.noteViews));
  const setSettings = useStore((s) => s.setSettings);
  const [naming, setNaming] = useState<string | null>(null);
  const style = useStore((s) => (s.state.settings.citationStyle === 'chicago' ? 'chicago' : 'mla'));

  const byKey = useMemo(() => comicsByNoteKey(library), [library]);
  const entries = useMemo(() => index.all.map((e) => ({ ...e, info: describePlace(e.note, e.place, library, byKey) })), [index, library, byKey]);

  const seriesOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of entries) if (e.place.seriesKey && !seen.has(e.place.seriesKey)) seen.set(e.place.seriesKey, e.info.series?.name ?? e.info.label);
    return [...seen.entries()].sort((a, b) => naturalCompare(a[1], b[1]));
  }, [entries]);

  // Who or what notes are about: named under "About", or linked to with [[their name]].
  const subjectOptions = useMemo(() => {
    const out = new Map<string, string>();
    for (const x of index.subjects) out.set(x.id, x.subject.name);
    for (const [id, t] of linkedTargets(index, library)) if (t.kind !== 'issue' && !out.has(id)) out.set(id, t.name);
    return [...out.entries()]
      .map(([id, name]) => ({ id, name, count: notesAbout(index, library, id).length }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [index, library]);
  const aboutIds = useMemo(() => (subject ? new Set(notesAbout(index, library, subject)) : null), [subject, index, library]);
  const shown = useMemo(() => {
    return entries.filter((e) => {
      if (tag && !(e.note.tags ?? []).includes(tag)) return false;
      if (seriesKey && e.place.seriesKey !== seriesKey) return false;
      if (kind === 'page' ? notePage(e.note) == null : kind === 'quote' ? !noteQuote(e.note) : kind !== 'all' && e.info.kind !== kind) return false;
      if (aboutIds && !aboutIds.has(e.id)) return false;
      return !q.trim() || noteMatches(e.note, e.info.label, q);
    });
  }, [entries, q, tag, seriesKey, kind, aboutIds]);

  const gaps = useMemo(
    () =>
      citationGaps(
        exportEntries(
          shown.map((e) => e.id),
          index,
          library,
        ),
      ),
    [shown, index, library],
  );

  if (!on) {
    return (
      <div className="page page-notes">
        <PageHeader title="Notes" />
        <EmptyState title="Notes are turned off">
          <p>
            Turn on notes and marginalia in{' '}
            <a className="text-link" href={routeHref({ name: 'settings' })}>
              Settings
            </a>{' '}
            to write notes on issues and series, and to export them with citations.
          </p>
        </EmptyState>
      </div>
    );
  }

  const exportAs = async (format: Format) => {
    if (!shown.length || busy) return;
    const list = exportEntries(
      shown.map((e) => e.id),
      index,
      library,
    );
    setBusy(format);
    try {
      await exportNotes(list, format, style);
    } finally {
      setBusy(null);
    }
  };

  const filtered = !!(q.trim() || tag || seriesKey || kind !== 'all' || subject);
  const current = viewFilter({ q, seriesKey, kind: kind === 'all' ? undefined : kind, subject, tag: tag ?? undefined });
  const openView = (v: NoteView) => {
    setQ(v.q ?? '');
    setSeriesKey(v.seriesKey ?? '');
    setKind(v.kind ?? 'all');
    setSubject(v.subject ?? '');
    if ((v.tag ?? null) !== tag) navigate(v.tag ? { name: 'notes', tag: v.tag } : { name: 'notes' });
  };
  const saveView = (name: string) => {
    const view: NoteView = { id: newViewId(), name: name.trim().slice(0, 80) };
    if (q.trim()) view.q = q.trim();
    if (seriesKey) view.seriesKey = seriesKey;
    if (kind !== 'all') view.kind = kind;
    if (subject) view.subject = subject;
    if (tag) view.tag = tag;
    setSettings({ noteViews: [...views.filter((v) => viewFilter(v) !== current), view].slice(-MAX_NOTE_VIEWS) });
    setNaming(null);
    toast(`Saved the view “${view.name}”`);
  };
  const removeView = (v: NoteView) => {
    setSettings({ noteViews: views.filter((x) => x.id !== v.id) });
    toast(`Took off the view “${v.name}”`, 'info', { label: 'Undo', run: () => setSettings({ noteViews: cleanNoteViews([...(useStore.getState().state.settings.noteViews ?? []), v]) }) });
  };
  const defaultName = () =>
    suggestViewName({
      q: q.trim(),
      series: seriesOptions.find(([k]) => k === seriesKey)?.[1],
      kind: kind === 'all' ? undefined : KIND_NAMES[kind],
      subject: subjectOptions.find((x) => x.id === subject)?.name,
      tag: tag ?? undefined,
    });

  return (
    <div className="page page-notes">
      <PageHeader title="Notes">
        <NotesImport />
        <a className="button button-quiet" href={routeHref({ name: 'bookmarks' })}>
          Bookmarks
        </a>
      </PageHeader>

      {index.all.length ? (
        <>
          <div className="toolbar">
            <input className="input input-filter" type="search" placeholder="Find words in your notes" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find words in your notes" />
            <div className="toolbar-group">
              <select className="select" value={seriesKey} onChange={(e) => setSeriesKey(e.target.value)} aria-label="Series">
                <option value="">Every series</option>
                {seriesOptions.map(([k, name]) => (
                  <option key={k} value={k}>
                    {name}
                  </option>
                ))}
              </select>
              <select className="select" value={kind} onChange={(e) => setKind(e.target.value as Kind)} aria-label="Notes on">
                <option value="all">Everything</option>
                <option value="issue">Notes on issues</option>
                <option value="page">Notes on pages</option>
                <option value="series">Notes on series</option>
                <option value="run">Notes on runs of issues</option>
                <option value="character">Notes on characters</option>
                <option value="quote">Notes with a quotation</option>
              </select>
              {subjectOptions.length ? (
                <select className="select" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="About">
                  <option value="">About anyone or anything</option>
                  {subjectOptions.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} ({x.count.toLocaleString()})
                    </option>
                  ))}
                </select>
              ) : null}
              <select className="select" value={tag ?? ''} onChange={(e) => navigate(e.target.value ? { name: 'notes', tag: e.target.value } : { name: 'notes' })} aria-label="Tag">
                <option value="">Every tag</option>
                {index.tags.map((t) => (
                  <option key={t.tag} value={t.tag}>
                    #{t.tag} ({t.count.toLocaleString()})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {views.length || filtered ? (
            <div className="notes-views" role="group" aria-label="Saved views">
              {views.length ? <span className="muted">Saved views:</span> : null}
              {views.map((v) => (
                <span key={v.id} className={`view-chip${viewFilter(v) === current ? ' is-current' : ''}`}>
                  <button type="button" className="view-open" aria-pressed={viewFilter(v) === current} onClick={() => openView(v)}>
                    {v.name}
                  </button>
                  <button type="button" className="subject-remove" aria-label={`Take off the view ${v.name}`} onClick={() => removeView(v)}>
                    <Icon name="close" size={12} />
                  </button>
                </span>
              ))}
              {filtered && !views.some((v) => viewFilter(v) === current) ? (
                naming != null ? (
                  <form
                    className="view-name-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (naming.trim()) saveView(naming);
                    }}
                  >
                    <label className="visually-hidden" htmlFor="note-view-name">
                      Name for this view
                    </label>
                    <input id="note-view-name" className="input input-small" value={naming} onChange={(e) => setNaming(e.target.value)} autoFocus maxLength={80} />
                    <button type="submit" className="button button-small button-primary" disabled={!naming.trim()}>
                      Save view
                    </button>
                    <button type="button" className="button button-small button-quiet" onClick={() => setNaming(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <button type="button" className="button button-small button-quiet" onClick={() => setNaming(defaultName())}>
                    <Icon name="plus" size={14} />
                    Save this view
                  </button>
                )
              ) : null}
            </div>
          ) : null}

          <div className="notes-export">
            <p className="lede">
              {filtered ? `${shown.length.toLocaleString()} of ${plural(index.all.length, 'note')}` : plural(shown.length, 'note')}
              {tag ? ` tagged #${tag}` : ''}.
            </p>
            <div className="button-row">
              <span className="muted">Export {filtered ? 'these' : 'all'}:</span>
              {(
                [
                  ['zip', 'Markdown and images (ZIP)'],
                  ['pdf', 'PDF notebook'],
                  ['md', 'Markdown'],
                  ['json', 'JSON'],
                ] as const
              ).map(([f, label]) => (
                <button key={f} type="button" className="button" onClick={() => void exportAs(f)} disabled={!shown.length || !!busy} aria-busy={busy === f || undefined}>
                  {busy === f ? (f === 'pdf' ? 'Laying out…' : 'Exporting…') : label}
                </button>
              ))}
            </div>
            <div className="button-row">
              <span className="muted">Citation files:</span>
              {(
                [
                  ['biblatex', 'biblatex'],
                  ['bibtex', 'BibTeX'],
                  ['csl', 'CSL-JSON'],
                  ['ris', 'RIS'],
                ] as const
              ).map(([f, label]) => (
                <button key={f} type="button" className="button" onClick={() => void exportAs(f)} disabled={!shown.length || !!busy}>
                  {label}
                </button>
              ))}
            </div>
            <p className="muted">
              Citations in {STYLE_NAMES[style]}.{' '}
              <a className="text-link" href={routeHref({ name: 'settings' })}>
                Change in Settings
              </a>
              . biblatex names artists in their own roles; BibTeX can’t, so it puts them in a note. CSL-JSON and RIS are for Zotero, EndNote and Mendeley.
            </p>
            {gaps.length ? (
              <details className="notes-gaps">
                <summary>
                  {gaps.length === 1 ? '1 issue or series is' : `${gaps.length.toLocaleString()} issues and series are`} missing details its citation needs
                </summary>
                <ul>
                  {gaps.map((g, i) => (
                    <li key={i}>
                      <button type="button" className="link-button" onClick={() => openPlace(g.place)}>
                        {g.place.label}
                      </button>{' '}
                      <span className="muted">no {g.missing.join(', no ')}</span>
                    </li>
                  ))}
                </ul>
                <p className="muted">Open one to fill in its details (Edit details on an issue’s card). Exports leave a missing detail out rather than guess it.</p>
              </details>
            ) : null}
          </div>

          {shown.length ? (
            <ul className="note-list note-list-page">
              {shown.map((e) => (
                <NoteItem key={e.id} id={e.id} note={e.note} about={<NoteAbout place={e.info} />} />
              ))}
            </ul>
          ) : (
            <p className="muted">No notes match.</p>
          )}
        </>
      ) : (
        <EmptyState title="No notes yet">
          <p>Open an issue's card, or a series page, and choose Add a note. In the reader, the pen at the top writes notes on a page or on a part of it.</p>
        </EmptyState>
      )}
    </div>
  );
}
