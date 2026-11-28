/** Weekly backups in Dropbox (F10): one when the newest is a week old, the last four kept, looked at once a day. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyAnnotations, emptyCollection, emptyLists, emptyMeta, emptyState } from '../../lib/types';

const files = new Map<string, number>(); // backup path -> size
const kv = new Map<string, unknown>();
const deleted: string[] = [];
let uploads = 0;

vi.mock('../../lib/dropbox/api', () => ({
  DropboxError: class DropboxError extends Error {
    isNotFound = false;
  },
  dropbox: {
    signedIn: true,
    listFolder: async () => ({
      entries: [...files.entries()].map(([path, size]) => ({ '.tag': 'file', name: path.split('/').pop(), path_display: path, size })),
      cursor: '',
    }),
    upload: async (path: string, body: Blob) => {
      uploads++;
      files.set(path, body.size);
      return { rev: '1', size: body.size };
    },
    deleteFile: async (path: string) => {
      deleted.push(path);
      files.delete(path);
    },
    download: async () => ({ bytes: new Uint8Array(), meta: null }),
  },
}));
vi.mock('../../lib/storage', () => ({
  kvGet: async (k: string) => kv.get(k),
  kvSet: async (k: string, v: unknown) => void kv.set(k, v),
}));

const { backupPart } = await import('./backupActions');
const { backupName, newestBackupAt } = await import('../../lib/dropbox/backups');

const DAY = 24 * 60 * 60 * 1000;

function part(opts: { weekly?: boolean; empty?: boolean } = {}) {
  const state = emptyState();
  if (!opts.empty) state.reading = { 'id:1': { read: true, page: 1, pages: 2, updatedAt: 1 } };
  if (opts.weekly === false) state.settings.weeklyBackups = false;
  const store = { phase: 'ready', state, collection: emptyCollection(), lists: emptyLists(), annotations: emptyAnnotations(), meta: emptyMeta() };
  const p = backupPart({
    get: () => ({ ...store, makeBackup: () => p.actions.makeBackup() }) as never,
    set: () => {},
    changedAll: () => {},
    markPrecious: () => {},
    session: () => 1,
    blocked: () => false,
  });
  return p;
}

async function settle() {
  await vi.waitFor(() => expect(kv.has('backupLook')).toBe(true));
}

beforeEach(() => {
  files.clear();
  kv.clear();
  deleted.length = 0;
  uploads = 0;
});

describe('weekly backups in Dropbox (F10)', () => {
  it('saves one when there’s none, and keeps the last four', async () => {
    for (const d of ['2026-08-01', '2026-08-08', '2026-08-15', '2026-08-22']) files.set(`/Apps/Longbox/backups/longbox-backup-${d}.json.gz`, 10);
    part().scheduleWeekly(0);
    await settle();
    expect(uploads).toBe(1);
    expect(files.has(`/Apps/Longbox/backups/${backupName(Date.now())}`)).toBe(true);
    expect(deleted).toEqual(['/Apps/Longbox/backups/longbox-backup-2026-08-01.json.gz']);
    expect(files.size).toBe(4);
  });

  it('leaves it when the newest is under a week old, and looks again only the next day', async () => {
    files.set(`/Apps/Longbox/backups/${backupName(Date.now() - 3 * DAY)}`, 10);
    part().scheduleWeekly(0);
    await settle();
    expect(uploads).toBe(0);
    files.clear();
    part().scheduleWeekly(0);
    await new Promise((r) => setTimeout(r, 30));
    expect(uploads).toBe(0); // looked less than a day ago
  });

  it('does nothing when turned off, or with nothing of yours to back up', async () => {
    part({ weekly: false }).scheduleWeekly(0);
    part({ empty: true }).scheduleWeekly(0);
    await new Promise((r) => setTimeout(r, 30));
    expect(uploads).toBe(0);
    expect(kv.has('backupLook')).toBe(false);
  });

  it('reads the day a backup was made from its name', () => {
    expect(newestBackupAt([])).toBeNull();
    const at = newestBackupAt([{ name: 'longbox-backup-2026-10-19.json.gz', path: '/x', day: '2026-10-19', size: 1 }])!;
    expect(new Date(at).getDate()).toBe(19);
  });
});
