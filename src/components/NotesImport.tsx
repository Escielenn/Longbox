/**
 * Import notes: a Longbox notes export (JSON, or the ZIP with its images)
 * read back in. Says what it would do before doing it.
 */
import { useRef, useState } from 'react';
import { saveCrop } from '../lib/annotationImages';
import { plural } from '../lib/format';
import { NotesImportError, parseNotesFile, planImport, type ImportedNote, type ImportPlan } from '../lib/notesImport';
import { useStore } from '../store/store';
import { toast } from './Toast';

export function NotesImport() {
  const input = useRef<HTMLInputElement>(null);
  const importAnnotations = useStore((s) => s.importAnnotations);
  const [ready, setReady] = useState<{ name: string; incoming: ImportedNote[]; plan: ImportPlan } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const read = async (file: File) => {
    setError(null);
    try {
      const incoming = parseNotesFile(new Uint8Array(await file.arrayBuffer()));
      if (!incoming.length) {
        setError('That export has no notes Longbox can read.');
        return;
      }
      setReady({ name: file.name, incoming, plan: planImport(incoming, useStore.getState().annotations.notes) });
    } catch (e) {
      setError(e instanceof NotesImportError ? e.message : 'That file couldn’t be read.');
    }
  };

  const go = () => {
    if (!ready) return;
    const { plan, incoming } = ready;
    importAnnotations(plan.notes);
    // Images for the boxes of the notes that came in, so they show here and go up to Dropbox.
    for (const n of incoming) {
      const written = plan.notes[n.id];
      if (n.image && written?.crop) void saveCrop(n.id, written.crop, new Blob([n.image as BlobPart], { type: 'image/jpeg' })).catch(() => undefined);
    }
    setReady(null);
    toast(plan.added + plan.updated + plan.conflicts ? `Imported ${plural(plan.added + plan.updated + plan.conflicts, 'note')}` : 'Nothing new to import');
  };

  const p = ready?.plan;
  const changes = p ? p.added + p.updated + p.conflicts : 0;
  return (
    <>
      <button type="button" className="button button-quiet" onClick={() => input.current?.click()}>
        Import notes
      </button>
      <input
        ref={input}
        type="file"
        accept=".json,.zip,application/json,application/zip"
        hidden
        aria-label="Notes export to import"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void read(f);
        }}
      />
      {error ? (
        <p className="notes-import notes-import-error" role="alert">
          {error}{' '}
          <button type="button" className="link-button" onClick={() => setError(null)}>
            Close
          </button>
        </p>
      ) : null}
      {ready && p ? (
        <div className="notes-import" role="dialog" aria-label="Import notes">
          <p>
            <strong>{ready.name}</strong> has {plural(ready.incoming.length, 'note')}.{' '}
            {[
              p.added ? `${p.added.toLocaleString()} new` : '',
              p.updated ? `${p.updated.toLocaleString()} newer than yours` : '',
              p.conflicts ? `${p.conflicts.toLocaleString()} changed both here and in the file (both versions kept)` : '',
              p.unchanged ? `${p.unchanged.toLocaleString()} already here` : '',
            ]
              .filter(Boolean)
              .join(', ')}
            .
          </p>
          <div className="button-row">
            <button type="button" className="button button-primary" onClick={go} disabled={!changes}>
              {changes ? `Import ${plural(changes, 'note')}` : 'Nothing to import'}
            </button>
            <button type="button" className="button button-quiet" onClick={() => setReady(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
