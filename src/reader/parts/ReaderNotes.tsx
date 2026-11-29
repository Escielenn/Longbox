/**
 * The reader's margin: the notes on the page you're on, with buttons to
 * write one on the page or on a box you drag over a panel, the issue's
 * printed page numbering, and the rest of the issue's notes.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { NoteEditor, NoteItem, pageAnchor, pageWords, useAnnotationIndex, type NoteDraft } from '../../components/Annotations';
import { issueSubjects } from '../../lib/subjects';
import { Icon } from '../../components/Icon';
import { toast } from '../../components/Toast';
import { notePage, noteRect, notesByPage } from '../../lib/annotations';
import { saveCrop } from '../../lib/annotationImages';
import { ocrReady, readBalloon } from '../../lib/ocr';
import type { Comic } from '../../lib/library';
import type { NoteRect } from '../../lib/types';
import { useStore } from '../../store/store';
import { usePanelFocus } from './hooks';
import type { PageBox } from './NoteLayer';

/** A box just drawn, waiting for its note. */
export interface DrawnRegion {
  page: number;
  rect: NoteRect;
  /** Its image, made as it was drawn. */
  crop: { blob: Blob; url: string } | null;
  /** Drawn around a balloon to quote (key Q): its note opens on the quotation. */
  quote?: boolean;
}

type Reading = { state: 'reading'; first: boolean } | { state: 'read'; text: string } | { state: 'none' } | { state: 'failed' };

/** The words in a box drawn around a balloon (key Q), read once its image is made. */
function useBalloonText(drawn: DrawnRegion | null): Reading | null {
  const [reading, setReading] = useState<Reading | null>(null);
  const blob = drawn?.quote ? drawn.crop?.blob : undefined;
  useEffect(() => {
    if (!blob) {
      setReading(null);
      return;
    }
    let live = true;
    setReading({ state: 'reading', first: !ocrReady() });
    readBalloon(blob)
      .then((text) => live && setReading(text ? { state: 'read', text } : { state: 'none' }))
      .catch(() => live && setReading({ state: 'failed' }));
    return () => {
      live = false;
    };
  }, [blob]);
  return reading;
}

function readingWords(r: Reading | null): string | undefined {
  switch (r?.state) {
    case 'reading':
      return r.first ? 'Reading the balloon. The first time takes a little longer while the text reader loads.' : 'Reading the balloon…';
    case 'read':
      return 'Read from the balloon. Check it against the page: hand lettering can fool the reader.';
    case 'none':
      return 'No words could be read in this box. Type the quotation instead.';
    case 'failed':
      return 'The balloon couldn’t be read just now. Type the quotation instead.';
    default:
      return undefined;
  }
}

/** The boxes on each page of this issue, numbered as the notes panel lists them. */
export function useIssueBoxes(comic: Comic): { byPage: Map<number, string[]>; boxes: Map<number, PageBox[]>; whole: string[] } {
  const index = useAnnotationIndex();
  const notes = useStore((s) => s.annotations.notes);
  return useMemo(() => {
    // Oldest first on a page, so a note keeps its number as more are added.
    const ids = [...(index.byIssue.get(comic.noteKey) ?? [])].reverse();
    const byPage = notesByPage(ids, notes);
    const boxes = new Map<number, PageBox[]>();
    for (const [p, list] of byPage) {
      const b: PageBox[] = [];
      list.forEach((id, i) => {
        const rect = noteRect(notes[id]);
        if (rect) b.push({ id, rect, n: i + 1 });
      });
      if (b.length) boxes.set(p, b);
    }
    const whole = (index.byIssue.get(comic.noteKey) ?? []).filter((id) => notes[id] && notePage(notes[id]) == null);
    return { byPage, boxes, whole };
  }, [index, notes, comic.noteKey]);
}

/** Set which file page is printed page 1, from the page you're on. */
function PrintedPages({ comic, page }: { comic: Comic; page: number }) {
  const setComicOverride = useStore((s) => s.setComicOverride);
  const [editing, setEditing] = useState(false);
  const pageOne = comic.pageOne ?? null;
  const shownNow = pageOne != null && page >= pageOne ? String(page - pageOne + 1) : '';
  const [value, setValue] = useState(shownNow);
  if (!editing) {
    return (
      <p className="reader-notes-pages">
        <span className="muted">{pageOne != null ? `Printed page 1 is page ${pageOne + 1} of the file.` : 'Citations give the page’s place in the file until you set the printed page numbers.'}</span>{' '}
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setValue(shownNow);
            setEditing(true);
          }}
        >
          {pageOne != null ? 'Change' : 'Set printed page numbers'}
        </button>
      </p>
    );
  }
  const n = Number.parseInt(value, 10);
  const valid = Number.isInteger(n) && n >= 1 && n <= 10000;
  const save = () => {
    if (!valid) return;
    setComicOverride(comic.id, { pageOne: page - (n - 1) });
    setEditing(false);
    toast(`Page ${page + 1} is now printed page ${n}`);
  };
  return (
    <form
      className="reader-notes-pages-form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label className="field">
        <span>The printed page number on page {page + 1}</span>
        <input className="input" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.replace(/[^0-9]/g, ''))} autoFocus />
      </label>
      <div className="button-row">
        <button type="submit" className="button button-primary" disabled={!valid}>
          Save
        </button>
        {pageOne != null ? (
          <button
            type="button"
            className="button button-quiet"
            onClick={() => {
              setComicOverride(comic.id, { pageOne: undefined });
              setEditing(false);
              toast('Printed page numbers taken off');
            }}
          >
            Take off
          </button>
        ) : null}
        <button type="button" className="button button-quiet" onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function ReaderNotes({
  comic,
  current,
  pageSrc,
  showBoxes,
  onShowBoxes,
  onDraw,
  drawn,
  onDrawnDone,
  selected,
  onSelect,
  goTo,
  onClose,
}: {
  comic: Comic;
  /** The page or pages on screen. */
  current: number[];
  /** A page's image, for cutting out a box. */
  pageSrc: (page: number) => string | null;
  showBoxes: boolean;
  onShowBoxes: (on: boolean) => void;
  /** Start dragging a box on the page (around a balloon to quote, with quote). */
  onDraw: (on: boolean, quote?: boolean) => void;
  drawn: DrawnRegion | null;
  onDrawnDone: () => void;
  selected: string | null;
  onSelect: (id: string | null) => void;
  goTo: (page: number) => void;
  onClose: () => void;
}) {
  const notes = useStore((s) => s.annotations.notes);
  const addAnnotation = useStore((s) => s.addAnnotation);
  const updateAnnotation = useStore((s) => s.updateAnnotation);
  const { byPage, whole } = useIssueBoxes(comic);
  const reading = useBalloonText(drawn);
  const [writingOn, setWritingOn] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  // A box just drawn opens with its note's first box ready to type in (the quotation, for Q).
  usePanelFocus(ref, drawn ? '.note-editor textarea' : '.reader-notes-add');

  const elsewhere = [...byPage.keys()].filter((p) => !current.includes(p)).sort((a, b) => a - b);

  const library = useStore((s) => s.library);
  const suggest = useMemo(() => issueSubjects(library, comic), [library, comic]);

  const saveRegion = (d: NoteDraft) => {
    if (!drawn) return;
    const id = addAnnotation(pageAnchor(comic, drawn.page, drawn.rect), d.text, d.tags, comic.label, { subjects: d.subjects, quote: d.quote });
    if (drawn.crop) {
      const at = Date.now();
      void saveCrop(id, at, drawn.crop.blob)
        .then(() => updateAnnotation(id, { crop: at }))
        .catch(() => toast('The note is saved, but its image couldn’t be kept', 'error'));
    }
    onDrawnDone();
    onSelect(id);
    toast('Note saved');
  };

  return (
    <div ref={ref} className="reader-panel reader-notes" role="dialog" aria-label="Notes">
      <div className="reader-panel-head">
        <h2>Notes</h2>
        <button type="button" className="reader-btn" onClick={onClose} aria-label="Close notes">
          <Icon name="close" />
        </button>
      </div>

      <label className="reader-notes-toggle">
        <input type="checkbox" checked={showBoxes} onChange={(e) => onShowBoxes(e.target.checked)} />
        <span>Show boxes on the page</span>
        <span className="muted hint-keys">
          Key <kbd>O</kbd>
        </span>
      </label>

      <PrintedPages key={`${comic.id}:${current[0]}`} comic={comic} page={current[0]} />

      {drawn ? (
        <section className="reader-notes-page" aria-label={`New note on page ${drawn.page + 1}`}>
          <h3>
            {drawn.quote ? 'Quotation from' : 'Box on'} {pageWords(drawn.page, comic.pageOne).replace(/^P/, 'p')}
          </h3>
          {drawn.crop ? <img className="note-crop" src={drawn.crop.url} alt="The part of the page you marked" /> : null}
          <NoteEditor
            key={`${drawn.page}:${drawn.rect.x}:${drawn.rect.y}`}
            draftKey={`new:region:${comic.noteKey}:${drawn.page}`}
            saveLabel="Save note"
            suggestSubjects={suggest}
            focusQuote={drawn.quote}
            quoteFill={reading?.state === 'read' ? reading.text : undefined}
            quoteStatus={readingWords(reading)}
            onSave={saveRegion}
            onCancel={onDrawnDone}
          />
        </section>
      ) : null}

      {current.map((p) => {
        const ids = byPage.get(p) ?? [];
        return (
          <section key={p} className="reader-notes-page" aria-label={pageWords(p, comic.pageOne)}>
            <h3>{pageWords(p, comic.pageOne)}</h3>
            {ids.length ? (
              <ul className="note-list">
                {ids.map((id, i) =>
                  notes[id] ? <NoteItem key={id} id={id} note={notes[id]} n={i + 1} selected={selected === id} onSelect={() => onSelect(id)} onPage={goTo} here suggestSubjects={suggest} /> : null,
                )}
              </ul>
            ) : null}
            {writingOn === p ? (
              <NoteEditor
                draftKey={`new:page:${comic.noteKey}:${p}`}
                saveLabel="Save note"
                suggestSubjects={suggest}
                onSave={(d) => {
                  const id = addAnnotation(pageAnchor(comic, p), d.text, d.tags, comic.label, { subjects: d.subjects, quote: d.quote });
                  setWritingOn(null);
                  onSelect(id);
                  toast('Note saved');
                }}
                onCancel={() => setWritingOn(null)}
              />
            ) : (
              <div className="button-row">
                <button type="button" className="button reader-notes-add" onClick={() => setWritingOn(p)}>
                  <Icon name="plus" size={16} />
                  Note on this page
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={!pageSrc(p)}
                  onClick={() => {
                    onDrawnDone();
                    onDraw(true);
                  }}
                >
                  <Icon name="region" size={16} />
                  Mark a region
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={!pageSrc(p)}
                  onClick={() => {
                    onDrawnDone();
                    onDraw(true, true);
                  }}
                >
                  <Icon name="region" size={16} />
                  Quote a balloon
                  <span className="muted hint-keys">
                    {' '}
                    <kbd>Q</kbd>
                  </span>
                </button>
              </div>
            )}
          </section>
        );
      })}

      {elsewhere.length ? (
        <section className="reader-notes-page" aria-label="Notes on other pages">
          <h3>Other pages with notes</h3>
          <div className="reader-marks">
            {elsewhere.map((p) => (
              <button key={p} type="button" className="chip chip-dark" onClick={() => goTo(p)}>
                Page {p + 1} <span className="muted">({byPage.get(p)!.length})</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {whole.length ? (
        <section className="reader-notes-page" aria-label="Notes on the whole issue">
          <h3>On the whole issue</h3>
          <ul className="note-list">{whole.map((id) => (notes[id] ? <NoteItem key={id} id={id} note={notes[id]} /> : null))}</ul>
        </section>
      ) : null}
    </div>
  );
}
