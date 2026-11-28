/**
 * Notes and marginalia on screen: the mark that says an issue or series has
 * notes (always in the caption under a cover, never on it), the notes list
 * with its editor on the issue card and the series page, and the Markdown
 * the notes are written in.
 */
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { indexAnnotations, notePage, noteRect, parseTags, EMPTY_INDEX, type AnnotationIndex } from '../lib/annotations';
import { noteKeysByFile } from '../lib/annotationExport';
import { cropUrl } from '../lib/annotationImages';
import { citePage } from '../lib/cite';
import type { Comic, Library } from '../lib/library';
import type { Annotation, AnnotationAnchor, NoteRect, SyncedAnnotations } from '../lib/types';
import { openReader } from '../router';
import { useStore } from '../store/store';
import { Icon } from './Icon';
import { toast } from './Toast';

/** Notes and marginalia are turned on (Settings). */
export function useNotesEnabled(): boolean {
  return useStore((s) => s.state.settings.annotations === true);
}

let cached: { notes: SyncedAnnotations; library: Library; index: AnnotationIndex } | null = null;

/** Where every note is, worked out once for each change to the notes or the library. */
export function annotationIndex(notes: SyncedAnnotations, library: Library): AnnotationIndex {
  if (cached && cached.notes === notes && cached.library === library) return cached.index;
  const index = Object.keys(notes.notes).length ? indexAnnotations(notes, noteKeysByFile(library)) : EMPTY_INDEX;
  cached = { notes, library, index };
  return index;
}

export function useAnnotationIndex(): AnnotationIndex {
  const notes = useStore((s) => s.annotations);
  const library = useStore((s) => s.library);
  return annotationIndex(notes, library);
}

/** How many notes an issue has (0 while notes are turned off). */
export function useIssueNoteCount(noteKey: string): number {
  const on = useNotesEnabled();
  const index = useAnnotationIndex();
  return on ? (index.byIssue.get(noteKey)?.length ?? 0) : 0;
}

/** How many notes a series has, its own and its issues' (0 while notes are turned off). */
export function useSeriesNoteCount(seriesKey: string): number {
  const on = useNotesEnabled();
  const index = useAnnotationIndex();
  return on ? (index.inSeries.get(seriesKey) ?? 0) : 0;
}

/** The anchor for a note on a page of this comic (and on a box on that page). */
export function pageAnchor(comic: Comic, page: number, rect?: NoteRect): AnnotationAnchor {
  return { kind: 'issue', key: comic.noteKey, f: comic.id, h: comic.file.hash, page, ...(rect ? { rect } : {}) };
}

/** A bookmark's short note, made into a note on its page (the bookmark stays, without the note). */
export function turnBookmarkIntoNote(comic: Comic, page: number, text: string) {
  const store = useStore.getState();
  const id = store.addAnnotation(pageAnchor(comic, page), text.trim(), [], comic.label);
  store.setBookmarkNote(comic.id, page, '');
  toast(`Page ${page + 1}'s bookmark note is now a note`, 'info', {
    label: 'Undo',
    run: () => {
      const s = useStore.getState();
      s.deleteAnnotation(id);
      s.setBookmarkNote(comic.id, page, text);
    },
  });
}

/** "3 notes": a pen and a count, for a caption under a cover. Nothing when there are none. */
export function NotesMark({ count }: { count: number }) {
  if (!count) return null;
  const words = count === 1 ? '1 note' : `${count.toLocaleString()} notes`;
  return (
    <span className="notes-mark" title={words}>
      <Icon name="edit" size={12} />
      <span aria-hidden="true">{count.toLocaleString()}</span>
      <span className="visually-hidden">{words}</span>
    </span>
  );
}

// --- Markdown ----------------------------------------------------------------------

/** Links only to the web or mail: nothing a note could run. */
function safeHref(url: string): string | null {
  return /^(https?:\/\/|mailto:)/i.test(url.trim()) ? url.trim() : null;
}

/** Bold, italics, code and links inside one line of a note. */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[2] ?? m[3]) out.push(<strong key={k}>{m[2] ?? m[3]}</strong>);
    else if (m[4] ?? m[5]) out.push(<em key={k}>{m[4] ?? m[5]}</em>);
    else if (m[6]) out.push(<code key={k}>{m[6]}</code>);
    else {
      const href = safeHref(m[8]);
      out.push(
        href ? (
          <a key={k} className="text-link" href={href} target="_blank" rel="noopener noreferrer">
            {m[7]}
          </a>
        ) : (
          m[0]
        ),
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function lines(text: string[], key: string): ReactNode[] {
  return text.flatMap((l, i) => (i ? [<br key={`${key}-br${i}`} />, ...inline(l, `${key}-${i}`)] : inline(l, `${key}-${i}`)));
}

/**
 * A note's Markdown, shown: paragraphs, block quotes, bulleted and numbered
 * lists, headings, bold, italics, code and links. Built as elements, never as
 * HTML, so nothing in a note can run.
 */
export function NoteText({ text }: { text: string }) {
  const blocks = text.replace(/\r\n?/g, '\n').trim().split(/\n\s*\n/);
  return (
    <div className="note-text">
      {blocks.map((block, b) => {
        const rows = block.split('\n');
        const key = `b${b}`;
        if (rows.every((r) => /^\s*>/.test(r))) return <blockquote key={key}>{lines(rows.map((r) => r.replace(/^\s*>\s?/, '')), key)}</blockquote>;
        if (rows.every((r) => /^\s*[-*+]\s+/.test(r)))
          return (
            <ul key={key}>
              {rows.map((r, i) => (
                <li key={i}>{inline(r.replace(/^\s*[-*+]\s+/, ''), `${key}-${i}`)}</li>
              ))}
            </ul>
          );
        if (rows.every((r) => /^\s*\d+[.)]\s+/.test(r)))
          return (
            <ol key={key}>
              {rows.map((r, i) => (
                <li key={i}>{inline(r.replace(/^\s*\d+[.)]\s+/, ''), `${key}-${i}`)}</li>
              ))}
            </ol>
          );
        const h = /^(#{1,6})\s+(.*)$/.exec(rows[0]);
        if (h && rows.length === 1) return <p key={key} className="note-heading">{inline(h[2], key)}</p>;
        return <p key={key}>{lines(rows, key)}</p>;
      })}
    </div>
  );
}

// --- Writing -----------------------------------------------------------------------

const DRAFT_PREFIX = 'longbox-note-draft:';

function readDraft(key: string): { text: string; tags: string } | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_PREFIX + key);
    const d = raw ? (JSON.parse(raw) as { text?: unknown; tags?: unknown }) : null;
    return d && typeof d.text === 'string' ? { text: d.text, tags: typeof d.tags === 'string' ? d.tags : '' } : null;
  } catch {
    return null;
  }
}

function writeDraft(key: string, text: string, tags: string) {
  try {
    if (text.trim() || tags.trim()) window.localStorage.setItem(DRAFT_PREFIX + key, JSON.stringify({ text, tags }));
    else window.localStorage.removeItem(DRAFT_PREFIX + key);
  } catch {
    /* private mode: no draft kept */
  }
}

function clearDraft(key: string) {
  try {
    window.localStorage.removeItem(DRAFT_PREFIX + key);
  } catch {
    /* ignore */
  }
}

/**
 * The box a note is written in, with its tags. What's typed is kept on this
 * device as a draft until it's saved or cancelled, so closing the card by
 * accident loses nothing.
 */
export function NoteEditor({
  draftKey,
  initialText = '',
  initialTags = [],
  saveLabel,
  onSave,
  onCancel,
}: {
  /** Where the draft is kept while writing. */
  draftKey: string;
  initialText?: string;
  initialTags?: string[];
  saveLabel: string;
  onSave(text: string, tags: string[]): void;
  onCancel(): void;
}) {
  const index = useAnnotationIndex();
  const [draft] = useState(() => readDraft(draftKey));
  const [text, setText] = useState(draft?.text ?? initialText);
  const [tags, setTags] = useState(draft ? draft.tags : initialTags.join(', '));
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  const initialTagText = initialTags.join(', ');
  useEffect(() => {
    const t = setTimeout(() => {
      if (text === initialText && tags === initialTagText) clearDraft(draftKey);
      else writeDraft(draftKey, text, tags);
    }, 400);
    return () => clearTimeout(t);
  }, [draftKey, text, tags, initialText, initialTagText]);

  const save = () => {
    if (!text.trim()) return;
    clearDraft(draftKey);
    onSave(text.trim(), parseTags(tags));
  };
  const cancel = () => {
    clearDraft(draftKey);
    onCancel();
  };

  // Suggest tags already in use, for the tag being typed (after the last comma).
  const typed = tags.split(',').pop()?.trim().toLowerCase() ?? '';
  const done = new Set(parseTags(tags.split(',').slice(0, -1).join(',')));
  const suggestions = index.tags.filter((t) => !done.has(t.tag) && (!typed || t.tag.startsWith(typed.replace(/\s+/g, '-'))) && t.tag !== typed).slice(0, 8);
  const pick = (tag: string) => {
    const before = tags.split(',').slice(0, -1).map((t) => t.trim()).filter(Boolean);
    setTags([...before, tag].join(', ') + ', ');
  };

  return (
    <div className="note-editor">
      <label className="visually-hidden" htmlFor={`${id}-text`}>
        Note
      </label>
      <textarea
        id={`${id}-text`}
        ref={box}
        className="input note-input"
        value={text}
        rows={Math.min(14, Math.max(4, text.split('\n').length + 1))}
        placeholder="Write your note. Markdown works: *italics*, **bold**, > quotations, - lists."
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            save();
          }
        }}
      />
      <label className="field note-tags-field">
        <span>Tags, separated by commas</span>
        <input className="input" value={tags} placeholder="gender, chapter-3, panel-transition" onChange={(e) => setTags(e.target.value)} autoComplete="off" />
      </label>
      {suggestions.length ? (
        <p className="note-tag-suggestions">
          <span className="muted">Tags you've used:</span>{' '}
          {suggestions.map((t) => (
            <button key={t.tag} type="button" className="tag-chip" onClick={() => pick(t.tag)}>
              #{t.tag}
            </button>
          ))}
        </p>
      ) : null}
      <div className="button-row">
        <button type="button" className="button button-primary" onClick={save} disabled={!text.trim()}>
          {saveLabel}
        </button>
        <button type="button" className="button button-quiet" onClick={cancel}>
          Cancel
        </button>
        <span className="muted note-editor-hint hint-keys">Ctrl+Enter saves</span>
      </div>
    </div>
  );
}

function shortDate(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The image of a note's box, from this device or Dropbox; null until it's there (or when there's none). */
export function useCropUrl(id: string, at: number | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!at) {
      setUrl(null);
      return;
    }
    let live = true;
    void cropUrl(id, at).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [id, at]);
  return url;
}

/** "Page 14 (printed p. 12)" for a page, as the reader counts and as a citation gives it. */
export function pageWords(page: number, pageOne: number | null | undefined): string {
  const printed = citePage(page, pageOne).printed;
  return printed != null && printed !== page + 1 ? `Page ${page + 1} (printed p. ${printed})` : `Page ${page + 1}`;
}

/** Where on its issue a page note is: the page, the box's image, and a way to open the page. */
function NoteWhere({ id, note, onPage, here }: { id: string; note: Annotation; onPage?: (page: number) => void; here?: boolean }) {
  const page = notePage(note);
  const fileId = note.anchor.kind === 'issue' ? note.anchor.f : undefined;
  const comic = useStore((s) => (fileId ? s.library.byId.get(fileId) : undefined));
  const crop = useCropUrl(id, noteRect(note) ? note.crop : undefined);
  if (page == null) return null;
  const pw = pageWords(page, comic?.pageOne);
  const words = noteRect(note) ? `Box on ${pw.charAt(0).toLowerCase()}${pw.slice(1)}` : pw;
  const open = onPage ? () => onPage(page) : comic ? () => openReader(comic.id, page) : null;
  return (
    <div className="note-where">
      {crop ? <img className="note-crop" src={crop} alt={`The part of the page the note is about, on page ${page + 1}`} /> : null}
      {here ? null : (
        <p className="note-where-text">
          {open ? (
            <button type="button" className="link-button" onClick={open}>
              {words}
            </button>
          ) : (
            <span>{words}</span>
          )}
        </p>
      )}
    </div>
  );
}

/** One note: its text, tags and dates, with Edit and Delete. */
export function NoteItem({
  id,
  note,
  about,
  onPage,
  n,
  selected = false,
  onSelect,
  here = false,
}: {
  id: string;
  note: Annotation;
  about?: ReactNode;
  /** Go to the note's page (in the reader); by default its page opens in the reader. */
  onPage?: (page: number) => void;
  /** Its number on the page, matching its box. */
  n?: number;
  selected?: boolean;
  onSelect?: () => void;
  /** Shown on its own page (in the reader), so the page needn't be named. */
  here?: boolean;
}) {
  const updateAnnotation = useStore((s) => s.updateAnnotation);
  const deleteAnnotation = useStore((s) => s.deleteAnnotation);
  const restoreAnnotation = useStore((s) => s.restoreAnnotation);
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <li className="note-item is-editing">
        {about}
        <NoteEditor
          draftKey={`edit:${id}`}
          initialText={note.text}
          initialTags={note.tags ?? []}
          saveLabel="Save changes"
          onSave={(text, tags) => {
            updateAnnotation(id, { text, tags });
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }

  const changed = note.updatedAt - note.createdAt > 60_000;
  return (
    <li className={`note-item${selected ? ' is-selected' : ''}`} onFocus={onSelect}>
      {n != null ? (
        <span className="note-n" aria-hidden="true">
          {n}
        </span>
      ) : null}
      {about}
      <NoteWhere id={id} note={note} onPage={onPage} here={here} />
      {note.conflictOf ? <p className="note-conflict">The other version of a note that was changed on two devices at once. Keep what you need and delete the rest.</p> : null}
      <NoteText text={note.text} />
      <div className="note-foot">
        <span className="note-meta">
          {shortDate(note.createdAt)}
          {changed ? `, changed ${shortDate(note.updatedAt)}` : ''}
        </span>
        {note.tags?.length ? (
          <span className="note-tags">
            {note.tags.map((t) => (
              <Fragment key={t}>
                <a className="tag-chip" href={`#/notes?tag=${encodeURIComponent(t)}`}>
                  #{t}
                </a>{' '}
              </Fragment>
            ))}
          </span>
        ) : null}
        <span className="note-actions">
          <button type="button" className="button button-small button-quiet" onClick={() => setEditing(true)}>
            Edit
          </button>
          <button
            type="button"
            className="button button-small button-quiet"
            onClick={() => {
              deleteAnnotation(id);
              toast('Note deleted', 'info', { label: 'Undo', run: () => restoreAnnotation(id) });
            }}
          >
            Delete
          </button>
        </span>
      </div>
    </li>
  );
}

/**
 * The notes on one issue or series, newest first, with a button to write
 * another. Shows nothing while notes are turned off.
 */
export function NotesSection({ anchor, label, ids, page = false }: { anchor: AnnotationAnchor; label: string; ids: string[]; /** On a page (the series page) rather than the issue card. */ page?: boolean }) {
  const on = useNotesEnabled();
  const notes = useStore((s) => s.annotations.notes);
  const addAnnotation = useStore((s) => s.addAnnotation);
  const draftKey = `new:${anchor.kind}:${anchor.key}`;
  const [writing, setWriting] = useState(() => !!readDraft(draftKey));
  if (!on) return null;
  const H = page ? 'h2' : 'h3';
  const live = ids.filter((id) => notes[id] && !notes[id].deleted);
  return (
    <section className={page ? 'notes-section notes-panel' : 'notes-section'} aria-label={page ? 'Notes on the series' : 'Notes'}>
      <div className={page ? 'section-head' : 'sheet-section-head'}>
        <H>Notes</H>
        {live.length ? (
          <a className="muted notes-all-link" href="#/notes">
            All notes
          </a>
        ) : null}
      </div>
      {live.length ? (
        <ul className="note-list">
          {live.map((id) => (
            <NoteItem key={id} id={id} note={notes[id]} />
          ))}
        </ul>
      ) : !writing ? (
        <p className="muted">No notes yet.</p>
      ) : null}
      {writing ? (
        <NoteEditor
          draftKey={draftKey}
          saveLabel="Save note"
          onSave={(text, tags) => {
            addAnnotation(anchor, text, tags, label);
            setWriting(false);
            toast('Note saved');
          }}
          onCancel={() => setWriting(false)}
        />
      ) : (
        <button type="button" className="button" onClick={() => setWriting(true)}>
          <Icon name="plus" size={16} />
          Add a note
        </button>
      )}
    </section>
  );
}
