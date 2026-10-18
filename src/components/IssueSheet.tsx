/**
 * The issue card: everything about one issue in one place. Rating, read,
 * print copy and bookmarks for issues you have, and rating, read and print
 * copy for issues you don't (so a print-only collection can live here too).
 *
 * Opened from anywhere through openIssueSheet(); DialogHost renders it, along
 * with the other dialogs that several screens share.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { CREATOR_ROLES } from '../lib/comicInfo';
import { issueLabel, plural } from '../lib/format';
import { noteKey, type Comic } from '../lib/library';
import { openReader } from '../router';
import { useStore, type NotePatch, type NoteTarget } from '../store/store';
import { StarInput } from './Collection';
import { useCoverProblem } from '../hooks/useCover';
import { Cover } from './Cover';
import { EditComicDialog } from './EditComicDialog';
import { Icon } from './Icon';
import { dropboxWebUrl } from './IssueTile';
import { Modal } from './Modal';
import { PrintCopiesDialog } from './PrintCopiesDialog';
import { toast } from './Toast';

export type SheetTarget = { kind: 'comic'; id: string } | { kind: 'gap'; seriesKey: string; cellKey: string; label: string };

interface DialogState {
  sheet: SheetTarget | null;
  editing: string | null;
  print: { seriesKey: string; preset?: string } | null;
}

const useDialogs = create<DialogState>(() => ({ sheet: null, editing: null, print: null }));

export const openIssueSheet = (sheet: SheetTarget) => useDialogs.setState({ sheet });
export const openComicEditor = (id: string) => useDialogs.setState({ sheet: null, editing: id });
export const openPrintCopies = (seriesKey: string, preset?: string) => useDialogs.setState({ sheet: null, print: { seriesKey, preset } });

export function DialogHost() {
  const { sheet, editing, print } = useDialogs();
  const library = useStore((s) => s.library);
  const editComic = editing ? library.byId.get(editing) : undefined;
  const printSeries = print ? library.seriesByKey.get(print.seriesKey) : undefined;
  return (
    <>
      {sheet ? <IssueSheet target={sheet} onClose={() => useDialogs.setState({ sheet: null })} /> : null}
      {editComic ? <EditComicDialog comic={editComic} onClose={() => useDialogs.setState({ editing: null })} /> : null}
      {printSeries ? <PrintCopiesDialog series={printSeries} preset={print?.preset} onClose={() => useDialogs.setState({ print: null })} /> : null}
    </>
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

  if (!series || (target.kind === 'comic' && !comic)) return null;

  const close = onClose;
  const title = shown ? issueLabel(shown) : `No. ${target.kind === 'gap' ? target.label : ''}`;
  const gapKey = target.kind === 'gap' ? target.cellKey : null;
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
            <Cover file={shown.file} title={series.name} number={issueLabel(shown)} priority={20} />
          </div>
        ) : (
          <div className={`sheet-cover sheet-cover-missing${print ? ' is-print' : ''}`} aria-hidden="true">
            <span>{target.kind === 'gap' ? target.label : ''}</span>
          </div>
        )}
        <div className="sheet-title">
          <p className="kicker">
            {series.name} · {title}
          </p>
          <h2>{shown?.title || `${series.name} ${title}`}</h2>
          {creators ? <p className="muted">{creators}</p> : null}
          {!shown ? <p className={`sheet-status${print ? '' : ' is-wanted'}`}>{print ? 'Print copy only. Not in your Dropbox.' : 'Wanted. Not in your Dropbox.'}</p> : null}
          {coverIssue ? <p className="sheet-cover-note">No cover: {coverIssue}</p> : null}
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
