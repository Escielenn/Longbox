/** Ratings, print copies, "read elsewhere" notes and bookmarks: the store's actions for them. */
import { bookmarkKey } from '../../lib/library';
import type { Bookmark, IssueNote, SyncedCollection } from '../../lib/types';
import type { Store, StoreActions } from './types';

export interface CollectionContext {
  get(): Store;
  /** Change the collection, then rebuild, keep and save it. */
  updateCollection(mutate: (c: SyncedCollection) => SyncedCollection): void;
}

type CollectionActions = Pick<StoreActions, 'setIssueNotes' | 'toggleBookmark' | 'removeBookmark' | 'setBookmarkNote'>;

export function collectionActions({ get, updateCollection }: CollectionContext): CollectionActions {
  return {
    setIssueNotes(targets, patch) {
      if (!targets.length) return;
      const now = Date.now();
      updateCollection((c) => {
        const notes = { ...c.notes };
        for (const t of targets) {
          const next: IssueNote = { ...(t.current ?? notes[t.key] ?? {}), updatedAt: now };
          if ('rating' in patch) {
            const r = Math.round(Number(patch.rating) || 0);
            if (r >= 1 && r <= 5) next.rating = r;
            else delete next.rating;
          }
          if ('print' in patch) {
            if (patch.print) next.print = true;
            else delete next.print;
          }
          if ('read' in patch) {
            if (patch.read) next.read = true;
            else delete next.read;
          }
          if (t.fileId) next.f = t.fileId;
          notes[t.key] = next;
        }
        return { ...c, notes };
      });
    },

    toggleBookmark(fileId, page) {
      const key = bookmarkKey(fileId, page);
      const prev = get().collection.bookmarks[key];
      const live = !!prev && !prev.deleted;
      const now = Date.now();
      const file = get().files.find((f) => f.id === fileId);
      const next: Bookmark = live
        ? { ...prev, deleted: true, updatedAt: now }
        : { f: fileId, page, createdAt: now, updatedAt: now, h: file?.hash, p: file?.path };
      updateCollection((c) => ({ ...c, bookmarks: { ...c.bookmarks, [key]: next } }));
      return !live;
    },

    removeBookmark(fileId, page) {
      const key = bookmarkKey(fileId, page);
      const prev = get().collection.bookmarks[key];
      if (!prev || prev.deleted) return;
      updateCollection((c) => ({ ...c, bookmarks: { ...c.bookmarks, [key]: { ...prev, deleted: true, updatedAt: Date.now() } } }));
    },

    setBookmarkNote(fileId, page, note) {
      const key = bookmarkKey(fileId, page);
      const prev = get().collection.bookmarks[key];
      if (!prev || prev.deleted) return;
      const text = note.trim().slice(0, 200);
      if ((prev.note ?? '') === text) return;
      const next: Bookmark = { ...prev, updatedAt: Date.now() };
      if (text) next.note = text;
      else delete next.note;
      updateCollection((c) => ({ ...c, bookmarks: { ...c.bookmarks, [key]: next } }));
    },
  };
}
