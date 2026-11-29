/**
 * The issue card: everything about one issue in one place. Rating, read,
 * print copy and bookmarks for issues you have, and rating, read and print
 * copy for issues you don't (so a print-only collection can live here too).
 *
 * Opened from anywhere through openIssueSheet(); DialogHost renders it, along
 * with the other dialogs that several screens share.
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { CREATOR_ROLES } from '../lib/comicInfo';
import { clearCustomCover, setCustomCover } from '../lib/covers';
import { SHOP_NAME, shopCollectedUrl, shopIssueUrl } from '../lib/shop';
import { DropboxError } from '../lib/dropbox/api';
import { coverDate, issueLabel, plural } from '../lib/format';
import { lookUpIssue } from '../lib/cvDetails';
import { listItemsForComics, noteKey, type Comic, type Series } from '../lib/library';
import type { NewListItem } from '../lib/lists';
import { openReader } from '../router';
import { useStore, type NotePatch, type NoteTarget } from '../store/store';
import { CastChips, Expandable, StorylineChips } from './About';
import { NotesSection, turnBookmarkIntoNote, useAnnotationIndex, useNotesEnabled } from './Annotations';
import { StarInput } from './Collection';
import { useCoverProblem } from '../hooks/useCover';
import { Cover, CvImage } from './Cover';
import { EditComicDialog } from './EditComicDialog';
import { Icon } from './Icon';
import { dropboxWebUrl } from './IssueTile';
import { Modal } from './Modal';
import { PrintCopiesDialog } from './PrintCopiesDialog';
import { toast } from './Toast';
import { issueSubjects } from '../lib/subjects';
import { LinkedNotes } from './LinkedNotes';

export type SheetTarget = { kind: 'comic'; id: string } | { kind: 'gap'; seriesKey: string; cellKey: string; label: string };

interface DialogState {
  sheet: SheetTarget | null;
  editing: string | null;
  print: { seriesKey: string; preset?: string } | null;
  /** Comics being filed under another series. */
  move: string[] | null;
  publishers: boolean;
  duplicates: boolean;
  names: boolean;
  whatsNew: boolean;
  shortcuts: boolean;
  /** Issues on their way to a reading list, and what to call them. */
  addToList: { items: NewListItem[]; what: string } | null;
}

const useDialogs = create<DialogState>(() => ({
  sheet: null,
  editing: null,
  print: null,
  move: null,
  publishers: false,
  duplicates: false,
  names: false,
  whatsNew: false,
  shortcuts: false,
  addToList: null,
}));

export const openIssueSheet = (sheet: SheetTarget) => useDialogs.setState({ sheet });
export const openComicEditor = (id: string) => useDialogs.setState({ sheet: null, editing: id });
export const openPrintCopies = (seriesKey: string, preset?: string) => useDialogs.setState({ sheet: null, print: { seriesKey, preset } });
export const openMoveToSeries = (comicIds: string[]) => useDialogs.setState({ sheet: null, move: comicIds });
export const openPublishers = () => useDialogs.setState({ publishers: true });
export const openDuplicates = () => useDialogs.setState({ duplicates: true });
export const openNameCleanup = () => useDialogs.setState({ names: true });
export const openWhatsNew = () => useDialogs.setState({ whatsNew: true });
export const openShortcuts = () => useDialogs.setState({ shortcuts: true });
/** Add some of your comics to a reading list; `what` names them ("Saga No. 4", "Saga"). */
export const openAddToList = (comics: Comic[], what: string) =>
  useDialogs.setState({ sheet: null, addToList: { items: listItemsForComics(comics, useStore.getState().library.seriesByKey), what } });

// Opened now and then, so loaded when first needed rather than with the app.
const MoveToSeriesDialog = lazy(() => import('./MoveToSeriesDialog').then((m) => ({ default: m.MoveToSeriesDialog })));
const PublishersDialog = lazy(() => import('./PublishersDialog').then((m) => ({ default: m.PublishersDialog })));
const DuplicatesDialog = lazy(() => import('./DuplicatesDialog').then((m) => ({ default: m.DuplicatesDialog })));
const NamesDialog = lazy(() => import('./NamesDialog').then((m) => ({ default: m.NamesDialog })));
const WhatsNewDialog = lazy(() => import('./WhatsNewDialog').then((m) => ({ default: m.WhatsNewDialog })));
const AddToListDialog = lazy(() => import('./AddToListDialog').then((m) => ({ default: m.AddToListDialog })));
const ShortcutsDialog = lazy(() => import('./ShortcutsDialog').then((m) => ({ default: m.ShortcutsDialog })));

export function DialogHost() {
  const { sheet, editing, print, move, publishers, duplicates, names, whatsNew, shortcuts, addToList } = useDialogs();
  const library = useStore((s) => s.library);
  const editComic = editing ? library.byId.get(editing) : undefined;
  const printSeries = print ? library.seriesByKey.get(print.seriesKey) : undefined;
  return (
    <>
      {sheet ? <IssueSheet target={sheet} onClose={() => useDialogs.setState({ sheet: null })} /> : null}
      {editComic ? <EditComicDialog comic={editComic} onClose={() => useDialogs.setState({ editing: null })} /> : null}
      {printSeries ? <PrintCopiesDialog series={printSeries} preset={print?.preset} onClose={() => useDialogs.setState({ print: null })} /> : null}
      <Suspense fallback={null}>
        {move ? <MoveToSeriesDialog comicIds={move} onClose={() => useDialogs.setState({ move: null })} /> : null}
        {publishers ? <PublishersDialog onClose={() => useDialogs.setState({ publishers: false })} /> : null}
        {duplicates ? <DuplicatesDialog onClose={() => useDialogs.setState({ duplicates: false })} /> : null}
        {names ? <NamesDialog onClose={() => useDialogs.setState({ names: false })} /> : null}
        {whatsNew ? <WhatsNewDialog onClose={() => useDialogs.setState({ whatsNew: false })} /> : null}
        {shortcuts ? <ShortcutsDialog onClose={() => useDialogs.setState({ shortcuts: false })} /> : null}
        {addToList ? <AddToListDialog items={addToList.items} what={addToList.what} onClose={() => useDialogs.setState({ addToList: null })} /> : null}
      </Suspense>
    </>
  );
}

/**
 * What an issue is about, who's in it and the storylines it's part of: from
 * the file's tags, and from ComicVine (looked up when the card opens, for a
 * matched series).
 */
function IssueAbout({ series, comic, gapKey, onNavigate }: { series: Series; comic: Comic | undefined; gapKey: string | null; onNavigate: () => void }) {
  const cvKey = useStore((s) => s.state.settings.comicvineKey);
  const ensureCvDetails = useStore((s) => s.ensureCvDetails);
  const cvIssueId = comic ? comic.cvIssueId : gapKey ? (series.cv?.issueIds?.[gapKey] ?? null) : null;
  const gapDetail = useStore((s) => (!comic && cvIssueId ? (s.meta.cvIssues?.[String(cvIssueId)] ?? null) : null));
  const detail = comic ? comic.cvDetail : gapDetail;
  const [status, setStatus] = useState<{ loading: boolean; error: string | null }>({ loading: false, error: null });
  const cv = series.cv;

  useEffect(() => {
    if (!cv || !cvKey) return;
    if (!cv.issueIds) {
      // Matched before Longbox kept ComicVine's issue ids: get them first.
      setStatus({ loading: true, error: null });
      ensureCvDetails(cv.id).catch((err) => setStatus({ loading: false, error: (err as Error).message }));
      return;
    }
    if (!cvIssueId || detail) {
      setStatus({ loading: false, error: null });
      return;
    }
    let live = true;
    setStatus({ loading: true, error: null });
    lookUpIssue(cvIssueId).then(
      () => live && setStatus({ loading: false, error: null }),
      (err) => live && setStatus({ loading: false, error: (err as Error).message }),
    );
    return () => {
      live = false;
    };
  }, [cv, cvKey, cvIssueId, detail, ensureCvDetails]);

  const summary =
    comic?.summary ?? (detail && (detail.description || detail.deck) ? { text: detail.description || detail.deck || '', source: 'comicvine' as const } : null);
  const cast = comic ? [...comic.teams, ...comic.characters] : [...(detail?.teams ?? []), ...(detail?.characters ?? [])].map((r) => r.name);
  const storylines = comic ? comic.storylines : (detail?.arcs ?? []).map((a) => ({ key: `cv-${a.id}`, name: a.name }));

  if (!summary && !cast.length && !storylines.length && !status.loading && !status.error) {
    if (cv) return null;
    return <p className="sheet-about-hint">Match {series.name} on ComicVine (from the series page) to see what this issue is about, who’s in it and the storylines it’s part of.</p>;
  }
  return (
    <section className="sheet-about" aria-label="About this issue">
      {summary ? <Expandable text={summary.text} source={summary.source} url={detail?.url ?? null} /> : null}
      {status.loading && !summary ? <p className="muted">Getting the details from ComicVine…</p> : null}
      {status.error ? <p className="muted">{status.error}</p> : null}
      {cast.length ? (
        <div className="sheet-about-row">
          <span className="field-label">In it</span>
          <CastChips names={cast} onNavigate={onNavigate} />
        </div>
      ) : null}
      {storylines.length ? (
        <div className="sheet-about-row">
          <span className="field-label">Part of</span>
          <StorylineChips storylines={storylines} onNavigate={onNavigate} />
        </div>
      ) : null}
    </section>
  );
}

/** Swap in your own cover image, or go back to the comic's first page. */
function CoverActions({ comic }: { comic: Comic }) {
  const custom = useStore((s) => !!s.meta.comics[comic.file.hash]?.customCover);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const picked = e.target.files?.[0];
          e.target.value = '';
          if (!picked) return;
          if (!picked.type.startsWith('image/')) {
            toast('That file isn’t an image.', 'error');
            return;
          }
          const hadCustom = custom;
          setBusy(true);
          try {
            await setCustomCover(comic.file, picked);
            toast('Cover changed on all your devices', 'info', hadCustom ? undefined : { label: 'Undo', run: () => void clearCustomCover(comic.file) });
          } catch (err) {
            toast(err instanceof DropboxError ? `The new cover shows here, but it couldn’t be saved to Dropbox: ${err.message}` : 'That image couldn’t be read.', 'error');
          } finally {
            setBusy(false);
          }
        }}
      />
      <button type="button" className="button" onClick={() => input.current?.click()} disabled={busy}>
        <Icon name="image" size={18} /> {busy ? 'Saving' : 'Change cover'}
      </button>
      {custom ? (
        <button
          type="button"
          className="button button-quiet"
          onClick={() => {
            void clearCustomCover(comic.file);
            toast('Back to the comic’s own cover');
          }}
        >
          Use the original cover
        </button>
      ) : null}
    </>
  );
}

/** The story title, edited in place: Enter saves, Escape leaves it as it was. */
function EditableTitle({ comic, fallback }: { comic: Comic | undefined; fallback: string }) {
  const patchComicOverrides = useStore((s) => s.patchComicOverrides);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  if (!comic) return <h2>{fallback}</h2>;
  const save = () => {
    const t = text.trim();
    setEditing(false);
    if (t === (comic.title ?? '')) return;
    patchComicOverrides([comic.id], { title: t || undefined });
    toast(t ? 'Title saved' : 'Back to the title from the file');
  };
  if (editing) {
    return (
      <form
        className="title-edit"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <input
          className="input"
          value={text}
          autoFocus
          aria-label="Story title"
          placeholder="Story title"
          maxLength={200}
          onChange={(e) => setText(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setEditing(false);
            }
          }}
        />
      </form>
    );
  }
  return (
    <div className="editable-title">
      <h2>{comic.title || fallback}</h2>
      <button
        type="button"
        className="icon-button title-edit-button"
        aria-label={comic.title ? 'Edit the title' : 'Add a title'}
        title={comic.title ? 'Edit the title' : 'Add a title'}
        onClick={() => {
          setText(comic.title ?? '');
          setEditing(true);
        }}
      >
        <Icon name="edit" size={16} />
      </button>
    </div>
  );
}

function creatorLine(comic: Comic): string | null {
  const names: string[] = [];
  for (const role of CREATOR_ROLES) for (const n of comic.creators[role] ?? []) if (!names.includes(n)) names.push(n);
  return names.length ? names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '') : null;
}

function Check({ checked, onChange, title, hint }: { checked: boolean; onChange: (v: boolean) => void; title: string; hint: string }) {
  return (
    <label className="sheet-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="sheet-box" aria-hidden="true">
        <Icon name="tick" size={26} strokeWidth={3} />
      </span>
      <span className="sheet-check-text">
        <strong>{title}</strong>
        <span>{hint}</span>
      </span>
    </label>
  );
}

export function BookmarkRow({ comic, page, note, onJump }: { comic: Comic; page: number; note: string; onJump: () => void }) {
  const setBookmarkNote = useStore((s) => s.setBookmarkNote);
  const removeBookmark = useStore((s) => s.removeBookmark);
  const notesOn = useNotesEnabled();
  const [text, setText] = useState(note);
  useEffect(() => setText(note), [note]);
  return (
    <li className="bookmark-row">
      <span className="ribbon-mark" aria-hidden="true" />
      <button type="button" className="bookmark-page" onClick={onJump} aria-label={`Open page ${page + 1}`}>
        Page {page + 1}
      </button>
      <input
        className="bookmark-note"
        value={text}
        placeholder="Add a note"
        aria-label={`Note for page ${page + 1}`}
        maxLength={200}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => setBookmarkNote(comic.id, page, text)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
      {notesOn && note.trim() ? (
        <button type="button" className="button button-small button-quiet bookmark-to-note" onClick={() => turnBookmarkIntoNote(comic, page, note)}>
          Turn into a page note
        </button>
      ) : null}
      <button
        type="button"
        className="icon-button"
        aria-label={`Remove the bookmark on page ${page + 1}`}
        onClick={() => removeBookmark(comic.id, page)}
      >
        <Icon name="close" size={18} />
      </button>
    </li>
  );
}

export function IssueSheet({ target, onClose }: { target: SheetTarget; onClose: () => void }) {
  const library = useStore((s) => s.library);
  const setIssueNotes = useStore((s) => s.setIssueNotes);
  const markRead = useStore((s) => s.markRead);

  const comic = target.kind === 'comic' ? library.byId.get(target.id) : undefined;
  const series = comic ? library.seriesByKey.get(comic.seriesKey) : target.kind === 'gap' ? library.seriesByKey.get(target.seriesKey) : undefined;
  // A missing issue can turn into a real one while the sheet is open (a scan finds it).
  const gapComic = target.kind === 'gap' && series ? series.comics.find((c) => c.noteKey === noteKey(series.key, target.cellKey)) : undefined;
  const shown = comic ?? gapComic;
  const coverIssue = useCoverProblem(shown?.file.hash);
  const noteIndex = useAnnotationIndex();
  // Any link in the card (a note's "About" line, say) takes you elsewhere: the card goes with it.
  // Added once: a listener swapped while the hashchange is being handled would miss it.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const leave = () => closeRef.current();
    window.addEventListener('hashchange', leave);
    return () => window.removeEventListener('hashchange', leave);
  }, []);

  if (!series || (target.kind === 'comic' && !comic)) return null;

  const close = onClose;
  const title = shown ? issueLabel(shown) : `No. ${target.kind === 'gap' ? target.label : ''}`;
  const gapKey = target.kind === 'gap' ? target.cellKey : null;
  const gapCover = !shown && gapKey ? series.cvCovers?.[gapKey] : undefined;
  const note = shown ? shown.note : gapKey ? (series.notes.get(gapKey) ?? null) : null;
  const noteTarget: NoteTarget = shown ? { key: shown.noteKey, fileId: shown.id, current: shown.note } : { key: noteKey(series.key, gapKey!), current: note };
  const setNote = (patch: NotePatch) => setIssueNotes([noteTarget], patch);
  const rating = note?.rating ?? null;
  const read = shown ? shown.status === 'read' : !!note?.read;
  const print = !!note?.print;

  const pages = shown?.reading?.pages || shown?.pages || 0;
  const page = shown?.reading?.page ?? 0;
  const creators = shown ? creatorLine(shown) : null;
  const idx = shown ? series.comics.findIndex((c) => c.id === shown.id) : -1;

  return (
    <Modal open title={`${series.name} ${title}`} onClose={close} className="sheet" headerless>
      <div className="sheet-head">
        {shown ? (
          <div className="sheet-cover">
            <Cover file={shown.file} title={series.name} number={issueLabel(shown)} priority={20} fallback={shown.cvCover} prefer={shown.preferCvCover} />
          </div>
        ) : (
          <div className={`sheet-cover sheet-cover-missing${print ? ' is-print' : ''}${gapCover ? ' has-cover' : ''}`} aria-hidden="true">
            {gapCover ? <CvImage src={gapCover} className="sheet-cv-cover" /> : null}
            <span>{target.kind === 'gap' ? target.label : ''}</span>
          </div>
        )}
        <div className="sheet-title">
          <p className="kicker">
            {series.name} · {title}
          </p>
          <EditableTitle comic={shown} fallback={`${series.name} ${title}`} />
          {creators ? <p className="muted">{creators}</p> : null}
          {!shown ? <p className={`sheet-status${print ? '' : ' is-wanted'}`}>{print ? 'Print copy only. Not in your Dropbox.' : 'Wanted. Not in your Dropbox.'}</p> : null}
          {!shown && target.kind === 'gap' ? (
            <p className="sheet-shop">
              Buy at {SHOP_NAME}:{' '}
              <a className="text-link" href={shopIssueUrl(series.name, target.label)} target="_blank" rel="noopener noreferrer">
                this issue
              </a>
              {' · '}
              <a className="text-link" href={shopCollectedUrl(series.name)} target="_blank" rel="noopener noreferrer">
                collected editions
              </a>
            </p>
          ) : null}
          {coverIssue ? <p className="sheet-cover-note">{shown?.cvCover ? `Cover from ComicVine. ${coverIssue}` : `No cover: ${coverIssue}`}</p> : null}
          {gapCover ? <p className="sheet-cover-note">Cover from ComicVine</p> : null}
        </div>
        <button type="button" className="icon-button sheet-close" onClick={close} aria-label="Close">
          <Icon name="close" />
        </button>
      </div>

      <div className="sheet-fields">
        {shown ? (
          <div className="sheet-field">
            <span className="field-label">Progress</span>
            <span className="sheet-progress">
              {shown.status === 'reading' ? (
                <>
                  <mark>
                    Page {page + 1} of {pages}
                  </mark>
                  <span className="muted">{Math.round(shown.progress * 100)}%</span>
                </>
              ) : shown.status === 'read' ? (
                <span>Read{shown.reading?.readAt ? ` ${new Date(shown.reading.readAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}</span>
              ) : (
                <span className="muted">Not started{pages ? `, ${plural(pages, 'page')}` : ''}</span>
              )}
            </span>
          </div>
        ) : null}
        {shown && coverDate(shown) ? (
          <div className="sheet-field">
            <span className="field-label">Cover date</span>
            <span>{coverDate(shown)}</span>
          </div>
        ) : null}
        <div className="sheet-field">
          <span className="field-label" id="rating-label">
            Rating
          </span>
          <span className="sheet-rating">
            <StarInput
              value={rating}
              label="Your rating"
              onChange={(v) => setNote({ rating: v })}
            />
          </span>
        </div>
      </div>

      <div className="sheet-checks">
        <Check
          checked={read}
          title="Read it"
          hint={shown ? 'Here, in print or anywhere else' : 'In print or anywhere else'}
          onChange={(v) => {
            if (shown) markRead([shown.id], v);
            else setNote({ read: v });
          }}
        />
        <Check checked={print} title="I own the print copy" hint={shown ? 'Counts toward your print shelf' : 'Ticks it off your want list'} onChange={(v) => setNote({ print: v })} />
      </div>

      <IssueAbout series={series} comic={shown} gapKey={gapKey} onNavigate={close} />

      <NotesSection
        anchor={shown ? { kind: 'issue', key: shown.noteKey, f: shown.id, h: shown.file.hash } : { kind: 'issue', key: noteTarget.key }}
        label={shown ? shown.label : `${series.name} #${target.kind === 'gap' ? target.label : ''}`}
        ids={noteIndex.byIssue.get(shown ? shown.noteKey : noteTarget.key) ?? []}
        suggestSubjects={shown ? issueSubjects(library, shown) : undefined}
      />
      <LinkedNotes targetId={`issue:${shown ? shown.noteKey : noteTarget.key}`} exclude={noteIndex.byIssue.get(shown ? shown.noteKey : noteTarget.key)} />

      {shown ? (
        <section className="sheet-bookmarks" aria-label="Bookmarks">
          <div className="sheet-section-head">
            <h3>Bookmarks</h3>
            <span className="muted hint-keys">Press B while reading</span>
            <span className="muted hint-touch">Tap the ribbon while reading</span>
          </div>
          {shown.bookmarks.length ? (
            <ul>
              {shown.bookmarks.map((b) => (
                <BookmarkRow
                  key={b.page}
                  comic={shown}
                  page={b.page}
                  note={b.note ?? ''}
                  onJump={() => {
                    close();
                    openReader(shown.id, b.page);
                  }}
                />
              ))}
            </ul>
          ) : (
            <p className="muted">None yet. Tap the ribbon in the reader to mark a page to come back to.</p>
          )}
        </section>
      ) : null}

      <div className="sheet-actions">
        {shown ? (
          <button
            type="button"
            className="button button-primary button-wide"
            onClick={() => {
              close();
              openReader(shown.id);
            }}
          >
            <Icon name="play" size={18} />
            {shown.status === 'reading' ? `Continue from page ${page + 1}` : shown.status === 'read' ? 'Read again' : 'Start reading'}
          </button>
        ) : null}
        <div className="button-row">
          {shown && idx > 0 ? (
            <button
              type="button"
              className="button"
              onClick={() => {
                const ids = series.comics.slice(0, idx + 1).filter((c) => c.status !== 'read').map((c) => c.id);
                markRead(ids, true);
                close();
                toast(ids.length ? `Marked ${plural(ids.length, 'issue')} read` : 'Those were already read');
              }}
            >
              Read up to here
            </button>
          ) : null}
          {shown ? (
            <>
              <button type="button" className="button" onClick={() => openComicEditor(shown.id)}>
                Edit details
              </button>
              <button type="button" className="button" onClick={() => openMoveToSeries([shown.id])}>
                Move to series
              </button>
              <CoverActions comic={shown} />
              <button type="button" className="button button-quiet" onClick={() => window.open(dropboxWebUrl(shown.file.path), '_blank', 'noopener')}>
                <Icon name="external" size={16} />
                Dropbox
              </button>
            </>
          ) : (
            <button type="button" className="button" onClick={() => openPrintCopies(series.key, target.kind === 'gap' ? target.label : undefined)}>
              Note several print copies
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
