import { isComicFile } from '../parseFilename';
import type { FileEntry } from '../types';
import { dropbox, DropboxError, type DbxFileMetadata, type DbxMetadata } from './api';

export function toFileEntry(m: DbxFileMetadata, root: string): FileEntry {
  return {
    id: m.id,
    path: m.path_display,
    pathLower: m.path_lower,
    name: m.name,
    size: m.size,
    hash: m.content_hash ?? `${m.id}:${m.rev}`,
    modified: m.server_modified,
    root,
  };
}

function isComicEntry(e: DbxMetadata): e is DbxFileMetadata {
  return e['.tag'] === 'file' && isComicFile(e.name) && e.is_downloadable !== false;
}

export interface ScanResult {
  root: string;
  cursor: string;
  /** Full listing (when no cursor was given or the cursor expired). */
  files?: FileEntry[];
  /** Incremental changes since the cursor. */
  added?: FileEntry[];
  removedPaths?: string[];
}

/** List every comic under a folder, or just what changed since the last scan. */
export async function scanRoot(root: string, cursor: string | null, onProgress?: (seen: number) => void): Promise<ScanResult> {
  if (cursor) {
    try {
      const { entries, cursor: next } = await dropbox.listFolderContinue(cursor, onProgress);
      const added: FileEntry[] = [];
      const removedPaths: string[] = [];
      for (const e of entries) {
        if (e['.tag'] === 'deleted') removedPaths.push(e.path_lower);
        else if (isComicEntry(e)) added.push(toFileEntry(e, root));
      }
      return { root, cursor: next, added, removedPaths };
    } catch (err) {
      if (!(err instanceof DropboxError && err.isReset)) throw err;
    }
  }
  const { entries, cursor: next } = await dropbox.listFolder(root, true, onProgress);
  return { root, cursor: next, files: entries.filter(isComicEntry).map((e) => toFileEntry(e, root)) };
}

/** Apply an incremental scan to the current file list. */
export function applyScan(files: FileEntry[], result: ScanResult): FileEntry[] {
  if (result.files) {
    const others = files.filter((f) => f.root !== result.root);
    return [...others, ...result.files];
  }
  let next = files;
  if (result.removedPaths?.length) {
    const gone = result.removedPaths;
    next = next.filter((f) => f.root !== result.root || !gone.some((p) => f.pathLower === p || f.pathLower.startsWith(`${p}/`)));
  }
  if (result.added?.length) {
    const ids = new Set(result.added.map((f) => f.id));
    const paths = new Set(result.added.map((f) => f.pathLower));
    next = [...next.filter((f) => !ids.has(f.id) && !paths.has(f.pathLower)), ...result.added];
  }
  return next;
}

export interface FolderItem {
  name: string;
  path: string;
}

export async function listSubfolders(path: string): Promise<FolderItem[]> {
  const res = await dropbox.rpc<{ entries: DbxMetadata[]; has_more: boolean; cursor: string }>('files/list_folder', {
    path: path === '/' ? '' : path,
    recursive: false,
    limit: 2000,
  });
  const entries = [...res.entries];
  let page = res;
  while (page.has_more) {
    page = await dropbox.rpc('files/list_folder/continue', { cursor: page.cursor });
    entries.push(...page.entries);
  }
  return entries
    .filter((e) => e['.tag'] === 'folder')
    .map((e) => ({ name: e.name, path: e.path_display }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

/** Count comic files directly inside and below a folder, stopping early for big trees. */
export async function countComics(path: string, limit = 2000): Promise<number> {
  const res = await dropbox.rpc<{ entries: DbxMetadata[] }>('files/list_folder', {
    path: path === '/' ? '' : path,
    recursive: true,
    limit,
  });
  return res.entries.filter(isComicEntry).length;
}
