/**
 * The notes elsewhere that link here with [[its name]]: on an issue's card
 * and a series page, under its own notes, each with what it's attached to.
 * Shows nothing while notes are off or when nothing links here.
 */
import { useMemo } from 'react';
import { comicsByNoteKey, describePlace } from '../lib/annotationExport';
import { noteLinkIndex } from '../lib/noteLinks';
import { useStore } from '../store/store';
import { NoteItem, useAnnotationIndex, useNotesEnabled } from './Annotations';
import { NoteAbout } from './NoteAbout';

/** The ids of the notes linking to a target ("issue:saga#1", "series:saga", "character:hazel"), newest first. */
export function useLinkingNotes(targetId: string): string[] {
  const index = useAnnotationIndex();
  const library = useStore((s) => s.library);
  return noteLinkIndex(index, library).get(targetId) ?? [];
}

export function LinkedNotes({ targetId, exclude = [], page = false }: { targetId: string; /** Notes already shown above. */ exclude?: string[]; /** On a page rather than a card. */ page?: boolean }) {
  const on = useNotesEnabled();
  const index = useAnnotationIndex();
  const library = useStore((s) => s.library);
  const notes = useStore((s) => s.annotations.notes);
  const linking = useLinkingNotes(targetId);
  const byKey = useMemo(() => comicsByNoteKey(library), [library]);
  const entries = useMemo(() => {
    const skip = new Set(exclude);
    const places = new Map(index.all.map((e) => [e.id, e]));
    return linking
      .filter((id) => !skip.has(id))
      .map((id) => places.get(id))
      .filter((e): e is NonNullable<typeof e> => !!e)
      .map((e) => ({ ...e, info: describePlace(e.note, e.place, library, byKey) }));
  }, [linking, exclude, index, library, byKey]);
  if (!on || !entries.length) return null;
  const H = page ? 'h3' : 'h4';
  return (
    <section className="linked-notes" aria-label="Notes that link here">
      <H className="linked-notes-head">Notes that link here</H>
      <ul className="note-list">
        {entries.map((e) => (notes[e.id] ? <NoteItem key={e.id} id={e.id} note={notes[e.id]} about={<NoteAbout place={e.info} />} /> : null))}
      </ul>
    </section>
  );
}
