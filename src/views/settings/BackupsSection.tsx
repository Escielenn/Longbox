/** Settings, Backups: download one or a spreadsheet, restore one, and the weekly backups in Dropbox. */
import { useEffect, useRef, useState } from 'react';
import { RestoreDialog } from '../../components/RestoreDialog';
import { toast } from '../../components/Toast';
import { BackupError, decodeBackup, encodeBackup, type Backup } from '../../lib/backup';
import { BACKUP_DIR, backupName, downloadBackup, KEEP_BACKUPS, listBackups, type DropboxBackup } from '../../lib/dropbox/backups';
import { bytes } from '../../lib/format';
import { issuesCsv } from '../../lib/issuesCsv';
import { dayStamp, saveBlob } from '../../lib/saveFile';
import { useStore } from '../../store/store';
import { Choice, Section } from './common';

function dayLabel(day: string): string {
  const [y, m, d] = day.split('-').map((x) => parseInt(x, 10));
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' });
}

export function BackupsSection() {
  const weekly = useStore((s) => s.state.settings.weeklyBackups !== false);
  const setSettings = useStore((s) => s.setSettings);
  const [inDropbox, setInDropbox] = useState<DropboxBackup[] | 'error' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<{ backup: Backup; from: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void listBackups()
      .then(setInDropbox)
      .catch(() => setInDropbox('error'));
  }, []);

  const work = async (what: string, job: () => Promise<void>) => {
    setBusy(what);
    try {
      await job();
    } catch (err) {
      toast(err instanceof BackupError ? err.message : `Couldn’t ${what}: ${(err as Error)?.message ?? 'something went wrong'}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const download = () =>
    work('make the backup', async () => {
      const file = await encodeBackup(useStore.getState().makeBackup());
      saveBlob(file, backupName(Date.now(), file.type === 'application/gzip'));
    });

  const spreadsheet = () => {
    const s = useStore.getState();
    saveBlob(new Blob([issuesCsv(s.library, s.collection.notes)], { type: 'text/csv' }), `longbox-issues-${dayStamp()}.csv`);
  };

  const backUpNow = () =>
    work('save the backup to Dropbox', async () => {
      setInDropbox(await useStore.getState().backUpToDropbox());
      toast('Backup saved to Dropbox');
    });

  const open = (from: string, read: () => Promise<Uint8Array>) =>
    work('read the backup', async () => {
      setRestoring({ backup: await decodeBackup(await read()), from });
    });

  return (
    <Section
      title="Backups"
      description="Everything you’ve made in Longbox: reading, ratings and notes, bookmarks, reading lists, storyline orders, corrections, storylines and the covers you chose. Never your ComicVine key."
    >
      <div className="button-row">
        <button type="button" className="button" onClick={download} disabled={!!busy}>
          Download a backup
        </button>
        <button type="button" className="button" onClick={spreadsheet}>
          Download a spreadsheet
        </button>
        <button type="button" className="button" onClick={() => fileInput.current?.click()} disabled={!!busy}>
          Restore from a file…
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".gz,.json,application/gzip,application/json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) open(file.name, async () => new Uint8Array(await file.arrayBuffer()));
          }}
        />
      </div>
      <p className="muted">The spreadsheet lists every issue with what you’ve noted about it, for any spreadsheet app.</p>

      <div className="settings-row">
        <div>
          <strong>Weekly backups in Dropbox</strong>
          <div className="muted">
            Longbox saves one a week in <code>{BACKUP_DIR}</code> and keeps the last {KEEP_BACKUPS}.
          </div>
        </div>
        <Choice
          label="Weekly backups in Dropbox"
          value={weekly ? 'on' : 'off'}
          options={[
            ['on', 'On'],
            ['off', 'Off'],
          ]}
          onChange={(v) => setSettings({ weeklyBackups: v === 'on' ? undefined : false })}
        />
      </div>
      {inDropbox === 'error' ? (
        <p className="muted">Couldn’t look at the backups in Dropbox just now.</p>
      ) : inDropbox?.length ? (
        <ul className="backup-list" aria-label="Backups in Dropbox">
          {inDropbox.map((b) => (
            <li key={b.path} className="backup-row">
              <span>
                {dayLabel(b.day)} <span className="muted">{bytes(b.size)}</span>
              </span>
              <button
                type="button"
                className="button button-small"
                disabled={!!busy}
                aria-label={`Restore the backup from ${dayLabel(b.day)}`}
                onClick={() => open(`Backup from ${dayLabel(b.day)}`, () => downloadBackup(b.path))}
              >
                Restore…
              </button>
            </li>
          ))}
        </ul>
      ) : inDropbox ? (
        <p className="muted">None yet.</p>
      ) : null}
      <div className="button-row">
        <button type="button" className="button button-small" onClick={backUpNow} disabled={!!busy}>
          Back up to Dropbox now
        </button>
        {busy ? (
          <span className="muted" role="status">
            Working…
          </span>
        ) : null}
      </div>
      {restoring ? <RestoreDialog backup={restoring.backup} from={restoring.from} onClose={() => setRestoring(null)} /> : null}
    </Section>
  );
}
