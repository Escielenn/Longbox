/**
 * Backups in Dropbox: one a week in Apps/Longbox/backups, the last four kept,
 * named by the day they were made.
 */
import { dayStamp } from '../saveFile';
import { dropbox, DropboxError } from './api';

export const BACKUP_DIR = '/Apps/Longbox/backups';
/** How many backups Longbox keeps in Dropbox. */
export const KEEP_BACKUPS = 4;
/** How often Longbox saves one by itself. */
export const BACKUP_EVERY = 7 * 24 * 60 * 60 * 1000;

const NAME = /^longbox-backup-(\d{4}-\d{2}-\d{2})\.json(\.gz)?$/i;

export interface DropboxBackup {
  name: string;
  path: string;
  /** The day it was made, YYYY-MM-DD. */
  day: string;
  size: number;
}

/** The file name a backup made on this day gets. */
export function backupName(at: number, compressed = true): string {
  return `longbox-backup-${dayStamp(at)}.json${compressed ? '.gz' : ''}`;
}

/** Longbox's backups in Dropbox, newest first. */
export async function listBackups(): Promise<DropboxBackup[]> {
  try {
    const { entries } = await dropbox.listFolder(BACKUP_DIR, false);
    const out: DropboxBackup[] = [];
    for (const e of entries) {
      const m = e['.tag'] === 'file' ? NAME.exec(e.name) : null;
      if (m && e['.tag'] === 'file') out.push({ name: e.name, path: e.path_display, day: m[1], size: e.size });
    }
    return out.sort((a, b) => (a.day === b.day ? b.name.localeCompare(a.name) : b.day.localeCompare(a.day)));
  } catch (err) {
    if (err instanceof DropboxError && err.isNotFound) return [];
    throw err;
  }
}

/** When the newest backup in Dropbox was made (midday that day, local time), or null when there's none. */
export function newestBackupAt(backups: DropboxBackup[]): number | null {
  const day = backups[0]?.day;
  if (!day) return null;
  const [y, m, d] = day.split('-').map((x) => parseInt(x, 10));
  return new Date(y, m - 1, d, 12).getTime();
}

/** Save a backup to Dropbox (today's replaces one made earlier today), then keep only the last four. */
export async function saveBackupToDropbox(file: Blob, at = Date.now()): Promise<DropboxBackup[]> {
  const compressed = file.type === 'application/gzip';
  await dropbox.upload(`${BACKUP_DIR}/${backupName(at, compressed)}`, file, 'overwrite');
  const all = await listBackups();
  for (const old of all.slice(KEEP_BACKUPS)) await dropbox.deleteFile(old.path);
  return all.slice(0, KEEP_BACKUPS);
}

/** A backup's bytes, from Dropbox. */
export async function downloadBackup(path: string): Promise<Uint8Array> {
  return (await dropbox.download(path)).bytes;
}
