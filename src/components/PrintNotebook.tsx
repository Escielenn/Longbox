/**
 * The PDF notebook: notes laid out for paper, each issue under its citation,
 * each note with its page, the image of its box and its text. Made with the
 * browser's own print dialog ("Save as PDF"), so there's nothing to install.
 * While it prints, everything else on the page is hidden.
 */
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { citationGaps, issueKeyWords, notePosition, placeKey, type ExportEntry } from '../lib/annotationExport';
import { cropUrl } from '../lib/annotationImages';
import { citation, STYLE_NAMES, type CitationStyle } from '../lib/cite';
import { noteQuote, noteSubjects, runWords } from '../lib/annotations';
import { NoteQuote, NoteText } from './Annotations';

interface Group {
  key: string;
  title: string;
  places: { key: string; entries: ExportEntry[] }[];
}

function groups(entries: ExportEntry[]): Group[] {
  const out: Group[] = [];
  for (const e of entries) {
    const sKey = e.place.series?.key ?? `label:${e.place.label}`;
    let g = out[out.length - 1];
    if (!g || g.key !== sKey) {
      g = { key: sKey, title: e.place.series?.name ?? e.place.label, places: [] };
      out.push(g);
    }
    const pKey = placeKey(e);
    let p = g.places[g.places.length - 1];
    if (!p || p.key !== pKey) {
      p = { key: pKey, entries: [] };
      g.places.push(p);
    }
    p.entries.push(e);
  }
  return out;
}

function longDate(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
}

export function Notebook({ entries, style, images, now, title }: { entries: ExportEntry[]; style: CitationStyle; images: Map<string, string>; now: number; title?: string }) {
  const gaps = new Set(citationGaps(entries).map((g) => g.place));
  return (
    <article className="notebook">
      <header className="notebook-head">
        <h1>{title?.trim() || 'Notes from Longbox'}</h1>
        <p>
          {longDate(now)} · {entries.length} {entries.length === 1 ? 'note' : 'notes'} · Citations in {STYLE_NAMES[style]}
        </p>
      </header>
      {groups(entries).map((g) => (
        <section key={g.key} className="notebook-series">
          <h2>{g.title}</h2>
          {g.places.map((p) => {
            const place = p.entries[0].place;
            return (
              <section key={p.key} className="notebook-place">
                <h3>{place.kind === 'series' ? 'The series' : place.kind === 'character' ? 'The character' : place.kind === 'run' ? `Issues ${runWords((place.run ?? []).map(issueKeyWords))}` : place.label}</h3>
                {place.cite ? (
                  <div className="notebook-cite">
                    <NoteText text={citation(place.cite, style)} />
                  </div>
                ) : null}
                {gaps.has(place) ? <p className="notebook-gap">Citation incomplete: Longbox is missing some of this issue’s details.</p> : null}
                {p.entries.map((e) => {
                  const pos = notePosition(e);
                  const img = images.get(e.id);
                  return (
                    <div key={e.id} className="notebook-note">
                      {pos ? (
                        <p className="notebook-page">
                          {pos.rect ? 'A part of the page, ' : ''}
                          {pos.cite}
                          {pos.printed != null ? ` (page ${pos.filePage} of the file)` : ''}
                        </p>
                      ) : null}
                      {img ? <img className="notebook-crop" src={img} alt="" /> : null}
                      <NoteQuote note={e.note} />
                      {e.note.text.trim() || !noteQuote(e.note) ? <NoteText text={e.note.text.trim() || '(empty note)'} /> : null}
                      {noteSubjects(e.note).length ? <p className="notebook-meta">About {noteSubjects(e.note).map((x) => x.name).join(', ')}</p> : null}
                      <p className="notebook-meta">
                        Written {longDate(e.note.createdAt)}
                        {e.note.tags?.length ? ` · ${e.note.tags.map((t) => `#${t}`).join(' ')}` : ''}
                      </p>
                    </div>
                  );
                })}
              </section>
            );
          })}
        </section>
      ))}
    </article>
  );
}

/**
 * Lay the notes out over the app and open the print dialog. The notebook
 * stays on screen, with Print and Close, until the dialog is done with
 * (browsers differ on whether print() waits for it), so it can't vanish
 * before it's printed.
 */
export async function printNotebook(entries: ExportEntry[], style: CitationStyle, title?: string): Promise<void> {
  const images = new Map<string, string>();
  for (const e of entries) {
    if (!e.note.crop || !notePosition(e)?.image) continue;
    const url = await cropUrl(e.id, e.note.crop);
    if (url) images.set(e.id, url);
  }
  const host = document.createElement('div');
  host.className = 'print-notebook';
  host.setAttribute('role', 'dialog');
  host.setAttribute('aria-label', 'Notebook to print');
  document.body.appendChild(host);
  document.documentElement.classList.add('is-printing-notebook');
  const root = createRoot(host);
  let close = () => {};
  const closed = new Promise<void>((resolve) => {
    close = () => {
      window.removeEventListener('afterprint', close);
      window.removeEventListener('keydown', onKey);
      root.unmount();
      host.remove();
      document.documentElement.classList.remove('is-printing-notebook');
      resolve();
    };
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  flushSync(() =>
    root.render(
      <>
        <div className="notebook-bar">
          <span>Choose “Save as PDF” in the print dialog to keep it as a PDF.</span>
          <button type="button" className="button button-primary" onClick={() => window.print()}>
            Print
          </button>
          <button type="button" className="button" onClick={() => close()} autoFocus>
            Close
          </button>
        </div>
        <Notebook entries={entries} style={style} images={images} now={Date.now()} title={title} />
      </>,
    ),
  );
  window.addEventListener('keydown', onKey);
  // Wait for the images (a moment at most), so the first print has them.
  const loaded = Promise.all([...host.querySelectorAll('img')].map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined))));
  await Promise.race([loaded, new Promise((r) => window.setTimeout(r, 3000))]);
  window.addEventListener('afterprint', close);
  window.print();
  return closed;
}
