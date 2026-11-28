/** Notes and marginalia: the store's actions for writing, changing and deleting them. */
import { editedAnnotation, MAX_NOTE_LENGTH, cleanTags, newAnnotationId } from '../../lib/annotations';
import type { Annotation, SyncedAnnotations } from '../../lib/types';
import type { Store, StoreActions } from './types';

export interface AnnotationContext {
  get(): Store;
  /** Change the notes, then keep and save them. */
  updateAnnotations(mutate: (a: SyncedAnnotations) => SyncedAnnotations): void;
}

type AnnotationActions = Pick<StoreActions, 'addAnnotation' | 'updateAnnotation' | 'deleteAnnotation' | 'restoreAnnotation'>;

export function annotationActions({ get, updateAnnotations }: AnnotationContext): AnnotationActions {
  function change(id: string, make: (prev: Annotation, now: number) => Annotation) {
    const prev = get().annotations.notes[id];
    if (!prev) return;
    const next = make(prev, Date.now());
    updateAnnotations((a) => ({ ...a, notes: { ...a.notes, [id]: next } }));
  }

  return {
    addAnnotation(anchor, text, tags, label) {
      let id = newAnnotationId();
      while (get().annotations.notes[id]) id = newAnnotationId();
      const now = Date.now();
      const note: Annotation = { anchor, text: text.slice(0, MAX_NOTE_LENGTH), createdAt: now, updatedAt: now };
      const t = cleanTags(tags ?? []);
      if (t.length) note.tags = t;
      if (label) note.label = label;
      updateAnnotations((a) => ({ ...a, notes: { ...a.notes, [id]: note } }));
      return id;
    },

    updateAnnotation(id, patch) {
      const prev = get().annotations.notes[id];
      if (!prev || prev.deleted) return;
      const same =
        (!('text' in patch) || patch.text === prev.text) &&
        (!('tags' in patch) || JSON.stringify(cleanTags(patch.tags ?? [])) === JSON.stringify(prev.tags ?? [])) &&
        (!('anchor' in patch) || JSON.stringify(patch.anchor) === JSON.stringify(prev.anchor)) &&
        (!('label' in patch) || patch.label === prev.label) &&
        (!('crop' in patch) || patch.crop === prev.crop);
      if (same) return;
      change(id, (p, now) => editedAnnotation(p, patch, now));
    },

    deleteAnnotation(id) {
      change(id, (p, now) => ({ ...editedAnnotation(p, {}, now), deleted: true }));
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
