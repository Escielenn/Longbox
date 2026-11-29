/** Notes and marginalia: the store's actions for writing, changing and deleting them. */
import { cleanSubjects, cleanTags, editedAnnotation, MAX_NOTE_LENGTH, MAX_QUOTE_LENGTH, newAnnotationId } from '../../lib/annotations';
import type { Annotation, SyncedAnnotations } from '../../lib/types';
import type { Store, StoreActions } from './types';

export interface AnnotationContext {
  get(): Store;
  /** Change the notes, then keep and save them. */
  updateAnnotations(mutate: (a: SyncedAnnotations) => SyncedAnnotations): void;
}

type AnnotationActions = Pick<StoreActions, 'addAnnotation' | 'updateAnnotation' | 'deleteAnnotation' | 'restoreAnnotation' | 'importAnnotations'>;

export function annotationActions({ get, updateAnnotations }: AnnotationContext): AnnotationActions {
  function change(id: string, make: (prev: Annotation, now: number) => Annotation) {
    const prev = get().annotations.notes[id];
    if (!prev) return;
    const next = make(prev, Date.now());
    updateAnnotations((a) => ({ ...a, notes: { ...a.notes, [id]: next } }));
  }

  return {
    addAnnotation(anchor, text, tags, label, extra) {
      let id = newAnnotationId();
      while (get().annotations.notes[id]) id = newAnnotationId();
      const now = Date.now();
      const note: Annotation = { anchor, text: text.slice(0, MAX_NOTE_LENGTH), createdAt: now, updatedAt: now };
      const t = cleanTags(tags ?? []);
      if (t.length) note.tags = t;
      if (label) note.label = label;
      const subjects = cleanSubjects(extra?.subjects);
      if (subjects.length) note.subjects = subjects;
      const quote = (extra?.quote ?? '').trim().slice(0, MAX_QUOTE_LENGTH);
      if (quote) note.quote = quote;
      updateAnnotations((a) => ({ ...a, notes: { ...a.notes, [id]: note } }));
      return id;
    },

    updateAnnotation(id, patch, opts) {
      const prev = get().annotations.notes[id];
      if (!prev || prev.deleted) return;
      const same =
        (!('text' in patch) || patch.text === prev.text) &&
        (!('tags' in patch) || JSON.stringify(cleanTags(patch.tags ?? [])) === JSON.stringify(prev.tags ?? [])) &&
        (!('anchor' in patch) || JSON.stringify(patch.anchor) === JSON.stringify(prev.anchor)) &&
        (!('label' in patch) || patch.label === prev.label) &&
        (!('crop' in patch) || patch.crop === prev.crop) &&
        (!('subjects' in patch) || JSON.stringify(cleanSubjects(patch.subjects)) === JSON.stringify(cleanSubjects(prev.subjects))) &&
        (!('quote' in patch) || (patch.quote ?? '').trim() === (prev.quote ?? ''));
      if (same) return;
      // A quiet change moves the time on by a moment only: it still syncs, but the note doesn't read as edited.
      change(id, (p, now) => editedAnnotation(p, patch, opts?.quiet ? p.updatedAt + 1 : now));
    },

    deleteAnnotation(id) {
      change(id, (p, now) => ({ ...editedAnnotation(p, {}, now), deleted: true }));
    },

    importAnnotations(incoming) {
      if (!Object.keys(incoming).length) return;
      updateAnnotations((a) => ({ ...a, notes: { ...a.notes, ...incoming } }));
    },

    restoreAnnotation(id) {
      change(id, (p, now) => {
        const next = editedAnnotation(p, {}, now);
        delete next.deleted;
        return next;
      });
    },
  };
}
