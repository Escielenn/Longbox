/** What a backup holds, then restoring it: merged in, or in place of everything after asking. */
import { useEffect, useRef, useState } from 'react';
import { summarizeBackup, type Backup, type BackupSummary } from '../lib/backup';
import { plural } from '../lib/format';
import { versionLabel } from '../lib/version';
import { useStore } from '../store/store';
import { Modal } from './Modal';
import { toast } from './Toast';

/** The backup's contents, one line each, leaving out what it has none of. */
function holds(s: BackupSummary): string[] {
  const lines: string[] = [];
  if (s.read || s.started) lines.push([s.read ? `${plural(s.read, 'issue')} read` : '', s.started ? `${s.started.toLocaleString()} started` : ''].filter(Boolean).join(', '));
  if (s.ratings) lines.push(plural(s.ratings, 'rating'));
  if (s.print) lines.push(`${plural(s.print, 'issue')} owned in print`);
  if (s.readElsewhere) lines.push(`${plural(s.readElsewhere, 'issue')} read elsewhere`);
  if (s.bookmarks) lines.push(plural(s.bookmarks, 'bookmark'));
  if (s.annotations) lines.push(plural(s.annotations, 'note'));
  if (s.lists) lines.push(`${plural(s.lists, 'reading list')} (${plural(s.listIssues, 'issue')})`);
  if (s.orders) lines.push(plural(s.orders, 'storyline order'));
  if (s.corrections) lines.push(plural(s.corrections, 'correction'));
  if (s.storylines) lines.push(plural(s.storylines, 'storyline'));
  if (s.covers) lines.push(plural(s.covers, 'cover you chose', 'covers you chose'));
  return lines;
}

export function RestoreDialog({ backup, from, onClose }: { backup: Backup; from: string; onClose: () => void }) {
  const restore = useStore((s) => s.restoreBackup);
  const [confirming, setConfirming] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const replace = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  // Asking moves focus to Cancel, the safe choice; going back returns it to Replace everything.
  useEffect(() => {
    if (confirming) cancel.current?.focus();
    else if (asked.current) replace.current?.focus();
    asked.current ||= confirming;
  }, [confirming]);
  const sum = summarizeBackup(backup);
  const made = sum.madeAt ? new Date(sum.madeAt).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' }) : null;
  const lines = holds(sum);

  const go = (mode: 'merge' | 'replace') => {
    // What's here now, to put back with Undo.
    const before = useStore.getState().makeBackup();
    restore(backup, mode);
    onClose();
    toast(mode === 'merge' ? 'Backup merged into your library' : 'Everything replaced with the backup', 'info', {
      label: 'Undo',
      run: () => useStore.getState().restoreBackup(before, 'replace'),
    });
  };

  return (
    <Modal open title="Restore a backup" onClose={onClose} className="restore">
      <p>
        <strong>{from}</strong>
        <br />
        <span className="muted">
          {made ? `Made ${made}` : 'Made on an unknown date'}
          {sum.app ? ` by Longbox ${versionLabel(sum.app)}` : ''}.
        </span>
      </p>
      {lines.length ? (
        <ul className="restore-holds" aria-label="What the backup holds">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">It holds no reading, notes, bookmarks, lists or corrections.</p>
      )}
      {confirming ? (
        <div className="restore-confirm" role="alert">
          <p>
            <strong>Replace everything?</strong> Your reading, ratings, notes, bookmarks, reading lists, storyline orders, corrections, storylines and chosen
            covers become exactly what this backup holds, on every device. Anything you did since it was made is lost, though Undo puts it back for a moment.
          </p>
          <div className="button-row">
            <button type="button" className="button button-danger" onClick={() => go('replace')}>
              Replace everything
            </button>
            <button ref={cancel} type="button" className="button" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="muted">
            Merging keeps whatever changed more recently, here or in the backup, the way your devices merge. Replacing makes your library exactly the backup.
            Either way your comic folders and ComicVine key stay as they are.
          </p>
          <div className="button-row">
            <button type="button" className="button button-primary" onClick={() => go('merge')}>
              Merge into my library
            </button>
            <button ref={replace} type="button" className="button" onClick={() => setConfirming(true)}>
              Replace everything…
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
