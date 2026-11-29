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
import { toast } from '../components/Toast';
import { noteMatches, notePage, noteQuote } from '../lib/annotations';
import { printNotebook } from '../components/PrintNotebook';
import { citationGaps, citedWorks, comicsByNoteKey, describePlace, exportEntries, notesToJson, notesToMarkdown, type PlaceInfo } from '../lib/annotationExport';
import { cropBytes } from '../lib/annotationImages';
import { toBibtex, toCslJson, toRis } from '../lib/bibliography';
import { STYLE_NAMES } from '../lib/cite';
import { notesZip } from '../lib/notesZip';
import { plural } from '../lib/format';
import { naturalCompare } from '../lib/naturalSort';
import { dayStamp, saveBlob } from '../lib/saveFile';
import { APP_VERSION } from '../lib/version';
import { navigate, routeHref } from '../router';
import { useStore } from '../store/store';

type Kind = 'all' | 'issue' | 'page' | 'series' | 'character' | 'quote';
type Format = 'zip' | 'pdf' | 'md' | 'json' | 'bibtex' | 'biblatex' | 'csl' | 'ris';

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
  const style = useStore((s) => (s.state.settings.citationStyle === 'chicago' ? 'chicago' : 'mla'));

  const byKey = useMemo(() => comicsByNoteKey(library), [library]);
  const entries = useMemo(() => index.all.map((e) => ({ ...e, info: describePlace(e.note, e.place, library, byKey) })), [index, library, byKey]);

  const seriesOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of entries) if (e.place.seriesKey && !seen.has(e.place.seriesKey)) seen.set(e.place.seriesKey, e.info.series?.name ?? e.info.label);
    return [...seen.entries()].sort((a, b) => naturalCompare(a[1], b[1]));
  }, [entries]);

  const shown = useMemo(() => {
    return entries.filter((e) => {
      if (tag && !(e.note.tags ?? []).includes(tag)) return false;
      if (seriesKey && e.place.seriesKey !== seriesKey) return false;
      if (kind === 'page' ? notePage(e.note) == null : kind === 'quote' ? !noteQuote(e.note) : kind !== 'all' && e.info.kind !== kind) return false;
      if (subject && !(index.bySubject.get(subject) ?? []).includes(e.id)) return false;
      return !q.trim() || noteMatches(e.note, e.info.label, q);
    });
  }, [entries, q, tag, seriesKey, kind, subject, index]);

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
    const base = `longbox-notes-${dayStamp()}`;
    const works = citedWorks(list);
    const text = (body: string, type: string, ext: string) => saveBlob(new Blob([body], { type }), `${base}.${ext}`);
    setBusy(format);
    try {
      switch (format) {
        case 'zip': {
          const { zip, missingImages } = await notesZip(list, { style, app: APP_VERSION, getImage: cropBytes });
          saveBlob(new Blob([zip as BlobPart], { type: 'application/zip' }), `${base}.zip`);
          toast(missingImages ? `Exported ${plural(list.length, 'note')}. ${plural(missingImages, 'image')} couldn’t be fetched; connect to the internet and export again to include them.` : `Exported ${plural(list.length, 'note')}`);
          return;
        }
        case 'pdf':
          await printNotebook(list, style);
          return;
        case 'md':
          text(notesToMarkdown(list, { style }), 'text/markdown', 'md');
          break;
        case 'json':
          text(notesToJson(list, APP_VERSION), 'application/json', 'json');
          break;
        case 'bibtex':
        case 'biblatex':
          text(toBibtex(works, format), 'application/x-bibtex', format === 'biblatex' ? 'biblatex.bib' : 'bib');
          break;
        case 'csl':
          text(toCslJson(works), 'application/vnd.citationstyles.csl+json', 'csl.json');
          break;
        case 'ris':
          text(toRis(works), 'application/x-research-info-systems', 'ris');
          break;
      }
      toast(format === 'md' || format === 'json' ? `Exported ${plural(list.length, 'note')}` : `Exported ${plural(works.length, 'citation')}`);
    } catch {
      toast('The export didn’t work. Try again.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const filtered = !!(q.trim() || tag || seriesKey || kind !== 'all' || subject);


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
                <option value="character">Notes on characters</option>
                <option value="quote">Notes with a quotation</option>
              </select>
              {index.subjects.length ? (
                <select className="select" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="About">
                  <option value="">About anyone or anything</option>
                  {index.subjects.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.subject.name} ({x.count.toLocaleString()})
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
