/**
 * Notes about a character, creator or storyline, on its page: the notes
 * that name it as a subject (with what each is attached to), and on a
 * character's page the notes written on the character, with a way to write
 * one. Shows nothing while notes are turned off.
 */
import { useMemo, useState } from 'react';
import { characterAnchor, subjectId } from '../lib/annotations';
import { comicsByNoteKey, describePlace, exportEntries } from '../lib/annotationExport';
import { notesAbout } from '../lib/noteLinks';
import { exportNotes, type ExportFormat } from './notesExportRun';
import type { NoteSubject } from '../lib/types';
import { useStore } from '../store/store';
import { NoteEditor, NoteItem, useAnnotationIndex, useNotesEnabled } from './Annotations';
import { Icon } from './Icon';
import { NoteAbout } from './NoteAbout';
import { toast } from './Toast';

export function SubjectNotes({ subject, writable = false }: { subject: NoteSubject; /** A character's page: notes can be written on the character itself. */ writable?: boolean }) {
  const on = useNotesEnabled();
  const index = useAnnotationIndex();
  const library = useStore((s) => s.library);
  const notes = useStore((s) => s.annotations.notes);
  const addAnnotation = useStore((s) => s.addAnnotation);
  const anchor = useMemo(() => characterAnchor(subject.key), [subject.key]);
  const draftKey = `new:character:${subject.key}`;
  const [writing, setWriting] = useState(false);
  const ids = useMemo(() => notesAbout(index, library, subjectId(subject)), [index, library, subject]);
  const style = useStore((s) => (s.state.settings.citationStyle === 'chicago' ? 'chicago' : 'mla'));
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const byKey = useMemo(() => comicsByNoteKey(library), [library]);
  const entries = useMemo(() => {
    const places = new Map(index.all.map((e) => [e.id, e]));
    return ids
      .map((id) => places.get(id))
      .filter((e): e is NonNullable<typeof e> => !!e)
      .map((e) => ({ ...e, info: describePlace(e.note, e.place, library, byKey) }));
  }, [ids, index, library, byKey]);
  if (!on) return null;
  const own = (characterKey: string | undefined) => subject.kind === 'character' && characterKey === subject.key;
  return (
    <section className="notes-section notes-panel" aria-label={`Notes about ${subject.name}`}>
      <div className="section-head">
        <h2>Notes</h2>
        {entries.length ? (
          <a className="muted notes-all-link" href="#/notes">
            All notes
          </a>
        ) : null}
      </div>
      {entries.length ? (
        <div className="button-row notes-chapter-export">
          <span className="muted">Export these as a chapter on {subject.name}:</span>
          {(
            [
              ['zip', 'Markdown and images (ZIP)'],
              ['pdf', 'PDF notebook'],
              ['md', 'Markdown'],
            ] as const
          ).map(([f, label]) => (
            <button
              key={f}
              type="button"
              className="button button-small"
              disabled={!!busy}
              aria-busy={busy === f || undefined}
              onClick={async () => {
                setBusy(f);
                try {
                  await exportNotes(exportEntries(ids, index, library), f, style, `Notes on ${subject.name}`);
                } finally {
                  setBusy(null);
                }
              }}
            >
              {busy === f ? (f === 'pdf' ? 'Laying out…' : 'Exporting…') : label}
            </button>
          ))}
        </div>
      ) : null}
      {entries.length ? (
        <ul className="note-list">
          {entries.map((e) => (notes[e.id] ? <NoteItem key={e.id} id={e.id} note={notes[e.id]} about={own(e.info.characterKey) ? undefined : <NoteAbout place={e.info} />} /> : null))}
        </ul>
      ) : !writing ? (
        <p className="muted">
          No notes about {subject.name} yet.{' '}
          {writable ? 'Write one here, or name them' : 'Name them'} under “Say who or what it’s about” when you write a note on an issue, a page or a series (or link to them with [[{subject.name}]]), and it’s listed here too.
        </p>
      ) : null}
      {writable ? (
        writing ? (
          <NoteEditor
            draftKey={draftKey}
            saveLabel="Save note"
            onSave={(d) => {
              addAnnotation(anchor, d.text, d.tags, subject.name, { subjects: d.subjects, quote: d.quote });
              setWriting(false);
              toast('Note saved');
            }}
            onCancel={() => setWriting(false)}
          />
        ) : (
          <button type="button" className="button" onClick={() => setWriting(true)}>
            <Icon name="plus" size={16} />
            Add a note on {subject.name}
          </button>
        )
      ) : null}
    </section>
  );
}
