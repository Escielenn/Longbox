/**
 * Notes and marginalia on screen: the mark that says an issue or series has
 * notes (always in the caption under a cover, never on it), the notes list
 * with its editor on the issue card and the series page, and the Markdown
 * the notes are written in.
 */
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { cleanSubjects, indexAnnotations, notePage, noteRun, runAnchor, runWords, noteQuote, noteRect, noteSubjects, parseTags, subjectId, EMPTY_INDEX, type AnnotationIndex } from '../lib/annotations';
import { issueKeyWords, noteKeysByFile } from '../lib/annotationExport';
import { cropUrl } from '../lib/annotationImages';
import { citePage } from '../lib/cite';
import type { Comic, Library } from '../lib/library';
import { searchSubjects, subjectRoute, SUBJECT_KIND_NAMES } from '../lib/subjects';
import type { Annotation, AnnotationAnchor, NoteRect, NoteSubject, SyncedAnnotations } from '../lib/types';
import { openReader, routeHref } from '../router';
import { finishLink, linkBeingTyped, resolveLink, splitLinks, suggestLinks, type LinkKind } from '../lib/noteLinks';

const LINK_KIND_NAMES: Record<LinkKind, string> = { issue: 'issue', series: 'series', character: 'character', creator: 'creator', storyline: 'storyline' };
import { openIssueSheet } from './IssueSheet';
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

/** A [[link]] in a note: to the issue, series, character, creator or storyline of that name, or the name as written when there's none. */
function NoteLink({ name }: { name: string }) {
  const library = useStore((s) => s.library);
  const t = resolveLink(library, name);
  if (!t) {
    return (
      <span className="note-link-missing" title="Nothing in your library has this name yet">
        {name}
      </span>
    );
  }
  const href = routeHref(t.route);
  const comic = t.comic;
  return (
    <a
      className="text-link note-link"
      href={href}
      onClick={
        comic
          ? (e) => {
              // An issue opens its card, over its series page.
              e.preventDefault();
              const open = () => openIssueSheet({ kind: 'comic', id: comic.id });
              if (window.location.hash === href) open();
              else {
                window.addEventListener('hashchange', open, { once: true });
                window.location.hash = href.slice(1);
              }
            }
          : undefined
      }
    >
      {name}
    </a>
  );
}

/** Bold, italics, code and links inside one line of a note, with its [[links]]. */
function inline(text: string, key: string): ReactNode[] {
  const parts = splitLinks(text);
  if (parts.length === 1) return inlineMarks(text, key);
  return parts.flatMap((p, i): ReactNode[] => (i % 2 ? [<NoteLink key={`${key}-l${i}`} name={p.trim()} />] : inlineMarks(p, `${key}-t${i}`)));
}

/** Bold, italics, code and web links inside a piece of a line. */
function inlineMarks(text: string, key: string): ReactNode[] {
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

interface Draft {
  text: string;
  tags: string;
  quote: string;
  subjects: NoteSubject[];
}

function readDraft(key: string): Draft | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_PREFIX + key);
    const d = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    return d && typeof d.text === 'string'
      ? { text: d.text, tags: typeof d.tags === 'string' ? d.tags : '', quote: typeof d.quote === 'string' ? d.quote : '', subjects: cleanSubjects(d.subjects) }
      : null;
  } catch {
    return null;
  }
}

function writeDraft(key: string, d: Draft) {
  try {
    if (d.text.trim() || d.tags.trim() || d.quote.trim() || d.subjects.length) window.localStorage.setItem(DRAFT_PREFIX + key, JSON.stringify(d));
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

/** What the editor hands over when a note is saved. */
export interface NoteDraft {
  text: string;
  tags: string[];
  subjects: NoteSubject[];
  quote: string;
}

/** The subjects of a note being written: chips to take off, and a box that finds characters, creators, storylines and series by name. */
function SubjectPicker({ subjects, onChange, suggest }: { subjects: NoteSubject[]; onChange(next: NoteSubject[]): void; suggest: NoteSubject[] }) {
  const library = useStore((s) => s.library);
  const [typed, setTyped] = useState('');
  const id = useId();
  const have = new Set(subjects.map(subjectId));
  const found = typed.trim().length >= 2 ? searchSubjects(library, typed).filter((s) => !have.has(subjectId(s))) : suggest.filter((s) => !have.has(subjectId(s))).slice(0, 10);
  const add = (s: NoteSubject) => {
    onChange(cleanSubjects([...subjects, s]));
    setTyped('');
  };
  return (
    <div className="note-subjects-field">
      <label className="field">
        <span>About (characters, creators, storylines, series)</span>
        <input
          id={`${id}-subject`}
          className="input"
          value={typed}
          placeholder="Type a name"
          autoComplete="off"
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !typed.trim()) return;
            e.preventDefault();
            add(found[0] && typed.trim().length >= 2 ? found[0] : { kind: 'other', key: '', name: typed.trim() });
          }}
        />
      </label>
      {subjects.length ? (
        <ul className="subject-chips" aria-label="This note is about">
          {subjects.map((s) => (
            <li key={subjectId(s)}>
              <span className="subject-chip">
                <span className="subject-kind">{SUBJECT_KIND_NAMES[s.kind]}</span> {s.name}
                <button type="button" className="subject-remove" aria-label={`Take off ${s.name}`} onClick={() => onChange(subjects.filter((x) => subjectId(x) !== subjectId(s)))}>
                  <Icon name="close" size={12} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {found.length || typed.trim() ? (
        <p className="note-tag-suggestions">
          <span className="muted">{typed.trim().length >= 2 ? 'Matches:' : typed.trim() ? '' : 'In this issue:'}</span>{' '}
          {found.map((s) => (
            <button key={subjectId(s)} type="button" className="tag-chip" onClick={() => add(s)}>
              {s.name} <span className="muted">{SUBJECT_KIND_NAMES[s.kind].toLowerCase()}</span>
            </button>
          ))}
          {typed.trim() ? (
            <button type="button" className="tag-chip" onClick={() => add({ kind: 'other', key: '', name: typed.trim() })}>
              Add “{typed.trim()}” as written
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The box a note is written in, with its quotation, subjects and tags.
 * What's typed is kept on this device as a draft until it's saved or
 * cancelled, so closing the card by accident loses nothing.
 */
export function NoteEditor({
  draftKey,
  initialText = '',
  initialTags = [],
  initialSubjects = [],
  initialQuote = '',
  suggestSubjects = [],
  focusQuote = false,
  quoteFill,
  quoteStatus,
  saveLabel,
  onSave,
  onCancel,
}: {
  /** Where the draft is kept while writing. */
  draftKey: string;
  initialText?: string;
  initialTags?: string[];
  initialSubjects?: NoteSubject[];
  initialQuote?: string;
  /** Subjects to offer before anything is typed (the issue's characters and creators). */
  suggestSubjects?: NoteSubject[];
  /** Open on the quotation (a box drawn around a balloon to quote). */
  focusQuote?: boolean;
  /** Words read from the balloon: they fill the quotation when they arrive, unless something's been typed there. */
  quoteFill?: string;
  /** Said under the quotation (while the balloon is being read, and after). */
  quoteStatus?: ReactNode;
  saveLabel: string;
  onSave(draft: NoteDraft): void;
  onCancel(): void;
}) {
  const index = useAnnotationIndex();
  const [draft] = useState(() => readDraft(draftKey));
  const [text, setText] = useState(draft?.text ?? initialText);
  const [tags, setTags] = useState(draft ? draft.tags : initialTags.join(', '));
  const [quote, setQuote] = useState(draft ? draft.quote : initialQuote);
  const [subjects, setSubjects] = useState<NoteSubject[]>(draft ? draft.subjects : initialSubjects);
  const [showQuote, setShowQuote] = useState(() => focusQuote || !!(draft?.quote || initialQuote));
  const [showSubjects, setShowSubjects] = useState(() => !!(draft?.subjects.length || initialSubjects.length));
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const library = useStore((s) => s.library);
  const [caret, setCaret] = useState<number | null>(null);
  const linking = caret != null ? linkBeingTyped(text, caret) : null;
  const linkSuggestions = linking ? suggestLinks(library, linking.typed, 6) : [];
  const pickLink = (name: string) => {
    if (caret == null) return;
    const done = finishLink(text, caret, name);
    if (!done) return;
    setText(done.text);
    setCaret(done.caret);
    requestAnimationFrame(() => {
      const el = box.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(done.caret, done.caret);
    });
  };

  const quoteBox = useRef<HTMLTextAreaElement>(null);
  const quoteTyped = useRef(false);
  useEffect(() => {
    if (!quoteFill || quoteTyped.current) return;
    setQuote((q) => (q.trim() ? q : quoteFill));
    requestAnimationFrame(() => {
      const el = quoteBox.current;
      if (el && document.activeElement === el) el.setSelectionRange(el.value.length, el.value.length);
    });
  }, [quoteFill]);
  useEffect(() => {
    const el = focusQuote ? (quoteBox.current ?? box.current) : box.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  const initial = JSON.stringify({ text: initialText, tags: initialTags.join(', '), quote: initialQuote, subjects: initialSubjects });
  useEffect(() => {
    const t = setTimeout(() => {
      const now: Draft = { text, tags, quote, subjects };
      if (JSON.stringify(now) === initial) clearDraft(draftKey);
      else writeDraft(draftKey, now);
    }, 400);
    return () => clearTimeout(t);
  }, [draftKey, text, tags, quote, subjects, initial]);

  const canSave = !!(text.trim() || quote.trim());
  const save = () => {
    if (!canSave) return;
    clearDraft(draftKey);
    onSave({ text: text.trim(), tags: parseTags(tags), subjects, quote: quote.trim() });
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
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      save();
    }
  };

  return (
    <div className="note-editor">
      {showQuote ? (
        <label className="field note-quote-field">
          <span>Quotation: the exact words from a balloon or caption</span>
          <textarea
            ref={quoteBox}
            className="input note-quote-input"
            value={quote}
            rows={Math.min(6, Math.max(2, quote.split('\n').length, Math.ceil(quote.length / 48)))}
            onChange={(e) => {
              quoteTyped.current = true;
              setQuote(e.target.value);
            }}
            onKeyDown={keys}
          />
        </label>
      ) : null}
      {showQuote && quoteStatus ? (
        <p className="note-quote-status muted" role="status">
          {quoteStatus}
        </p>
      ) : null}
      <label className="visually-hidden" htmlFor={`${id}-text`}>
        Note
      </label>
      <textarea
        id={`${id}-text`}
        ref={box}
        className="input note-input"
        value={text}
        rows={Math.min(14, Math.max(4, text.split('\n').length + 1))}
        placeholder="Write your note. Markdown works: *italics*, **bold**, > quotations, - lists. [[Saga #1]] links to an issue, a series or a character."
        onChange={(e) => {
          setText(e.target.value);
          setCaret(e.target.selectionStart);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={keys}
      />
      {linkSuggestions.length ? (
        <p className="note-tag-suggestions note-link-suggestions">
          <span className="muted">Link to:</span>{' '}
          {linkSuggestions.map((t) => (
            <button key={t.id} type="button" className="tag-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => pickLink(t.name)}>
              {t.name} <span className="muted">{LINK_KIND_NAMES[t.kind]}</span>
            </button>
          ))}
        </p>
      ) : null}
      {showSubjects ? <SubjectPicker subjects={subjects} onChange={setSubjects} suggest={suggestSubjects} /> : null}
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
        <button type="button" className="button button-primary" onClick={save} disabled={!canSave}>
          {saveLabel}
        </button>
        <button type="button" className="button button-quiet" onClick={cancel}>
          Cancel
        </button>
        {!showQuote ? (
          <button type="button" className="button button-quiet" onClick={() => setShowQuote(true)}>
            Add a quotation
          </button>
        ) : null}
        {!showSubjects ? (
          <button type="button" className="button button-quiet" onClick={() => setShowSubjects(true)}>
            Say who or what it’s about
          </button>
        ) : null}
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

/** A note's quotation, set apart from the note. */
export function NoteQuote({ note }: { note: Annotation }) {
  const q = noteQuote(note);
  if (!q) return null;
  return (
    <blockquote className="note-quote">
      <span className="visually-hidden">Quotation: </span>
      {q.split('\n').map((line, i) => (
        <Fragment key={i}>
          {i ? <br /> : null}
          {line}
        </Fragment>
      ))}
    </blockquote>
  );
}

/** What a note is about, as links to each one's page. */
function NoteSubjectsLine({ note }: { note: Annotation }) {
  const subjects = noteSubjects(note);
  if (!subjects.length) return null;
  return (
    <p className="note-subjects">
      <span className="muted">About</span>{' '}
      {subjects.map((s, i) => {
        const route = subjectRoute(s);
        return (
          <Fragment key={subjectId(s)}>
            {i ? ', ' : null}
            {route ? (
              <a className="text-link" href={routeHref(route)}>
                {s.name}
              </a>
            ) : (
              <span>{s.name}</span>
            )}
          </Fragment>
        );
      })}
    </p>
  );
}

/** For a note on a run of issues, which ones. */
function NoteRunLine({ note }: { note: Annotation }) {
  const run = noteRun(note.anchor);
  if (!run) return null;
  return (
    <p className="note-run">
      <span className="muted">On issues</span> {runWords(run.map(issueKeyWords))}
      {run.length > 2 ? <span className="muted"> ({run.length} issues)</span> : null}
    </p>
  );
}

/** One note: its quotation, text, subjects, tags and dates, with Edit and Delete. */
export function NoteItem({
  id,
  note,
  about,
  onPage,
  n,
  selected = false,
  onSelect,
  here = false,
  suggestSubjects,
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
  /** Subjects to offer when editing it. */
  suggestSubjects?: NoteSubject[];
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
          initialSubjects={noteSubjects(note)}
          initialQuote={noteQuote(note) ?? ''}
          suggestSubjects={suggestSubjects}
          saveLabel="Save changes"
          onSave={(d) => {
            updateAnnotation(id, { text: d.text, tags: d.tags, subjects: d.subjects, quote: d.quote });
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
      {about ? null : <NoteRunLine note={note} />}
      {note.conflictOf ? <p className="note-conflict">The other version of a note that was changed on two devices at once. Keep what you need and delete the rest.</p> : null}
      <NoteQuote note={note} />
      {note.text.trim() ? <NoteText text={note.text} /> : null}
      <NoteSubjectsLine note={note} />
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
export function NotesSection({
  anchor,
  label,
  ids,
  page = false,
  suggestSubjects,
  heading = 'Notes',
  ariaLabel,
  runIssues,
}: {
  anchor: AnnotationAnchor;
  label: string;
  ids: string[];
  /** On a page (the series page) rather than the issue card. */
  page?: boolean;
  /** Subjects to offer when writing (the issue's characters and creators). */
  suggestSubjects?: NoteSubject[];
  heading?: string;
  ariaLabel?: string;
  /** On a series page: its issues in order, to write one note on several of them. */
  runIssues?: Array<{ key: string; label: string }>;
}) {
  const on = useNotesEnabled();
  const notes = useStore((s) => s.annotations.notes);
  const addAnnotation = useStore((s) => s.addAnnotation);
  const draftKey = `new:${anchor.kind}:${anchor.key}`;
  const [writing, setWriting] = useState(() => !!readDraft(draftKey));
  const runDraftKey = `new:run:${anchor.key}`;
  const [writingRun, setWritingRun] = useState(() => !!(runIssues?.length && readDraft(runDraftKey)));
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(() => Math.min(5, Math.max(0, (runIssues?.length ?? 1) - 1)));
  if (!on) return null;
  const H = page ? 'h2' : 'h3';
  const live = ids.filter((id) => notes[id] && !notes[id].deleted);
  return (
    <section className={page ? 'notes-section notes-panel' : 'notes-section'} aria-label={ariaLabel ?? (page ? 'Notes on the series' : 'Notes')}>
      <div className={page ? 'section-head' : 'sheet-section-head'}>
        <H>{heading}</H>
        {live.length ? (
          <a className="muted notes-all-link" href="#/notes">
            All notes
          </a>
        ) : null}
      </div>
      {live.length ? (
        <ul className="note-list">
          {live.map((id) => (
            <NoteItem key={id} id={id} note={notes[id]} suggestSubjects={suggestSubjects} />
          ))}
        </ul>
      ) : !writing ? (
        <p className="muted">No notes yet.</p>
      ) : null}
      {writingRun && runIssues?.length ? (
        <div className="run-note-writer">
          <fieldset className="run-pick">
            <legend>Which issues</legend>
            <label className="field">
              <span>From</span>
              <select className="select" value={from} onChange={(e) => setFrom(Number(e.target.value))}>
                {runIssues.map((r, i) => (
                  <option key={r.key} value={i}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>To</span>
              <select className="select" value={to} onChange={(e) => setTo(Number(e.target.value))}>
                {runIssues.map((r, i) => (
                  <option key={r.key} value={i}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          </fieldset>
          <NoteEditor
            draftKey={runDraftKey}
            saveLabel="Save note"
            suggestSubjects={suggestSubjects}
            onSave={(d) => {
              const [a, b] = from <= to ? [from, to] : [to, from];
              const picked = runIssues.slice(a, b + 1);
              const runLabel = `${label} ${runWords(picked.map((r) => issueKeyWords(r.key)))}`;
              addAnnotation(runAnchor(anchor.key, picked.map((r) => r.key)), d.text, d.tags, runLabel, { subjects: d.subjects, quote: d.quote });
              setWritingRun(false);
              toast(`Note saved on ${picked.length === 1 ? '1 issue' : `${picked.length} issues`}`);
            }}
            onCancel={() => setWritingRun(false)}
          />
        </div>
      ) : null}
      {writingRun ? null : writing ? (
        <NoteEditor
          draftKey={draftKey}
          saveLabel="Save note"
          suggestSubjects={suggestSubjects}
          onSave={(d) => {
            addAnnotation(anchor, d.text, d.tags, label, { subjects: d.subjects, quote: d.quote });
            setWriting(false);
            toast('Note saved');
          }}
          onCancel={() => setWriting(false)}
        />
      ) : (
        <span className="button-row">
          <button type="button" className="button" onClick={() => setWriting(true)}>
            <Icon name="plus" size={16} />
            Add a note
          </button>
          {runIssues && runIssues.length > 1 ? (
            <button type="button" className="button button-quiet" onClick={() => setWritingRun(true)}>
              <Icon name="plus" size={16} />
              Add a note on several issues
            </button>
          ) : null}
        </span>
      )}
    </section>
  );
}
