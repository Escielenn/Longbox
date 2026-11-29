/**
 * Keeping page notes on the right page.
 *
 * Each note on a page keeps a tiny fingerprint of that page's image (taken
 * the first time the page is on screen with the note's file). When the comic's
 * file has since been replaced by another scan, opening it in the reader
 * checks each page note: one whose page is still in the same place moves to
 * the new file without a word; one whose page seems to have moved (a scan with
 * an extra ad, say), or can't be found, is put to you, one at a time.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAnnotationIndex, useNotesEnabled } from '../../components/Annotations';
import { notePage } from '../../lib/annotations';
import type { Comic } from '../../lib/library';
import { cleanFingerprint, findPage, pageFingerprint } from '../../lib/pageFingerprint';
import type { Annotation, AnnotationAnchor } from '../../lib/types';
import { useStore } from '../../store/store';
import type { LoadedPage } from '../useComicArchive';

export type Relocation =
  | { id: string; page: number; kind: 'moved'; to: number }
  | { id: string; page: number; kind: 'lost' }
  /** Written before Longbox kept fingerprints: there's nothing to compare. */
  | { id: string; page: number; kind: 'unchecked' };

type IssueAnchor = Extract<AnnotationAnchor, { kind: 'issue' }>;

function issueAnchor(n: Annotation | undefined): IssueAnchor | null {
  return n && !n.deleted && n.anchor.kind === 'issue' ? n.anchor : null;
}

/** Is this note on this comic's file (rather than another copy of the issue)? */
function onThisFile(a: IssueAnchor, comic: Comic): boolean {
  return !a.f || a.f === comic.id;
}

/**
 * Fingerprints page notes as their pages show, and checks them against a
 * replaced file. Returns the notes that need you to say where they go.
 */
export function useNoteRelocation(
  comic: Comic,
  ready: boolean,
  pageCount: number,
  pages: Array<LoadedPage | null>,
  requestPage: (index: number) => Promise<LoadedPage> | null,
): { pending: Relocation[]; resolve: (r: Relocation, choice: 'move' | 'keep') => Promise<void> } {
  const on = useNotesEnabled();
  const index = useAnnotationIndex();
  const notes = useStore((s) => s.annotations.notes);
  const updateAnnotation = useStore((s) => s.updateAnnotation);
  const hash = comic.file.hash;
  const ids = useMemo(() => (index.byIssue.get(comic.noteKey) ?? []).filter((id) => notePage(notes[id]) != null), [index, comic.noteKey, notes]);
  const [pending, setPending] = useState<Relocation[]>([]);

  // Fingerprints of this file's pages, worked out once each.
  const fps = useRef(new Map<number, Promise<string | null>>());
  useEffect(() => {
    fps.current = new Map();
  }, [hash]);
  const fpAt = (p: number): Promise<string | null> => {
    let f = fps.current.get(p);
    if (!f) {
      const loaded = pages[p];
      const req = loaded ? Promise.resolve(loaded) : requestPage(p);
      f = req ? req.then((pg) => pageFingerprint(pg.url)).catch(() => null) : Promise.resolve(null);
      fps.current.set(p, f);
    }
    return f;
  };

  // Fingerprint the page notes on this file whose pages are loaded and have none yet.
  const busy = useRef(new Set<string>());
  useEffect(() => {
    if (!on || !ready || !hash) return;
    for (const id of ids) {
      const a = issueAnchor(notes[id]);
      if (!a || !onThisFile(a, comic) || (a.h && a.h !== hash) || cleanFingerprint(a.fp) || busy.current.has(id)) continue;
      const page = a.page!;
      if (!pages[page]) continue;
      busy.current.add(id);
      void fpAt(page).then((fp) => {
        const now = issueAnchor(useStore.getState().annotations.notes[id]);
        if (fp && now && now.page === page && !cleanFingerprint(now.fp)) updateAnnotation(id, { anchor: { ...now, h: hash, fp } }, { quiet: true });
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, ready, hash, ids, notes, pages]);

  // Check the notes written on the file this one replaced, once per opening.
  const checked = useRef<string | null>(null);
  useEffect(() => {
    if (!on || !ready || !hash || !pageCount) return;
    const stale = ids.filter((id) => {
      const a = issueAnchor(notes[id]);
      return a && onThisFile(a, comic) && a.h && a.h !== hash;
    });
    const key = `${hash}:${stale.join(',')}`;
    if (!stale.length || checked.current === key) return;
    checked.current = key;
    let live = true;
    void (async () => {
      const out: Relocation[] = [];
      for (const id of stale) {
        const a = issueAnchor(useStore.getState().annotations.notes[id]);
        if (!a) continue;
        const page = a.page!;
        const fp = cleanFingerprint(a.fp);
        if (!fp) {
          out.push({ id, page, kind: 'unchecked' });
          continue;
        }
        const found = await findPage(fp, page, pageCount, fpAt);
        if (!live) return;
        if (found.kind === 'same') {
          const here = await fpAt(page);
          updateAnnotation(id, { anchor: { ...a, h: hash, ...(here ? { fp: here } : {}) } }, { quiet: true });
        } else if (found.kind === 'moved') out.push({ id, page, kind: 'moved', to: found.to });
        else out.push({ id, page, kind: 'lost' });
      }
      if (live) setPending(out);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, ready, hash, pageCount, ids, notes]);

  const resolve = async (r: Relocation, choice: 'move' | 'keep') => {
    setPending((list) => list.filter((x) => x.id !== r.id));
    const a = issueAnchor(useStore.getState().annotations.notes[r.id]);
    if (!a) return;
    const page = choice === 'move' && r.kind === 'moved' ? r.to : r.page;
    const fp = page < pageCount ? await fpAt(page) : null;
    const anchor: IssueAnchor = { ...a, page, h: hash };
    if (fp) anchor.fp = fp;
    else delete anchor.fp;
    // Moving is a change you made; keeping it where it was is only bookkeeping.
    updateAnnotation(r.id, { anchor }, { quiet: choice === 'keep' });
  };

  return { pending: on ? pending : [], resolve };
}

/** The first note waiting to be placed, as a bar over the reader. */
export function NoteRelocationBar({ pending, resolve, goTo }: { pending: Relocation[]; resolve: (r: Relocation, choice: 'move' | 'keep') => Promise<void>; goTo: (page: number) => void }) {
  const r = pending[0];
  if (!r) return null;
  const more = pending.length > 1 ? ` (${pending.length - 1} more after this)` : '';
  const text =
    r.kind === 'moved'
      ? `This comic’s file was replaced. A note on page ${r.page + 1} seems to be about page ${r.to + 1} now.`
      : r.kind === 'lost'
        ? `This comic’s file was replaced. Longbox couldn’t find the page a note on page ${r.page + 1} was about.`
        : `This comic’s file was replaced since a note on page ${r.page + 1} was written. Check it’s still on the right page.`;
  return (
    <div className="reader-goto reader-relocate" role="status" aria-live="polite">
      <span>
        {text}
        {more}
      </span>
      <span className="button-row">
        {r.kind === 'moved' ? (
          <button type="button" className="button button-small button-primary" onClick={() => void resolve(r, 'move').then(() => goTo(r.to))}>
            Move it to page {r.to + 1}
          </button>
        ) : null}
        <button type="button" className="button button-small" onClick={() => void resolve(r, 'keep')}>
          Keep it on page {r.page + 1}
        </button>
        <button type="button" className="button button-small button-quiet" onClick={() => goTo(r.kind === 'moved' ? r.to : r.page)}>
          Look at page {(r.kind === 'moved' ? r.to : r.page) + 1}
        </button>
      </span>
    </div>
  );
}
