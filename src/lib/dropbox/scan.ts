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

/** Is `child` inside `parent` (Dropbox paths ignore case)? */
function inside(parent: string, child: string): boolean {
  if (parent === '/') return child !== '/';
  return child.toLowerCase().startsWith(`${parent.toLowerCase()}/`);
}

/**
 * The folders to scan: each once (Dropbox paths ignore case), and none inside
 * another chosen folder, whose scan already covers it. Choosing the whole
 * Dropbox and a folder in it would otherwise list every comic twice.
 */
export function normalizeRoots(roots: string[]): string[] {
  const byLower = new Map<string, string>();
  for (const raw of roots) {
    const r = raw === '' ? '/' : raw.replace(/\/+$/, '') || '/';
    if (!byLower.has(r.toLowerCase())) byLower.set(r.toLowerCase(), r);
  }
  const clean = [...byLower.values()];
  return clean.filter((r) => !clean.some((p) => p !== r && inside(p, r)));
}

/**
 * One entry per Dropbox file, and only files under the folders being scanned.
 * A file listed under a folder that's no longer scanned on its own, because a
 * chosen folder around it covers it, moves to that folder rather than going:
 * the outer folder's next scan only reports changes, not files it has already
 * listed (or that an older Longbox filed under the inner folder instead).
 */
export function tidyFiles(files: FileEntry[], roots: string[]): FileEntry[] {
  const rootSet = new Set(roots);
  const seen = new Set<string>();
  const out: FileEntry[] = [];
  let changed = false;
  for (const f of files) {
    let entry = f;
    if (!rootSet.has(f.root)) {
      const cover = roots.find((r) => r === '/' || f.pathLower.startsWith(`${r.toLowerCase()}/`));
      if (!cover) {
        changed = true;
        continue;
      }
      entry = { ...f, root: cover };
      changed = true;
    }
    if (seen.has(entry.id)) {
      changed = true;
      continue;
    }
    seen.add(entry.id);
    out.push(entry);
  }
  return changed ? out : files;
}

/** Apply an incremental scan to the current file list. */
/**
 * Give fresh listings the date each file was first seen. A file Longbox
 * already knew (same Dropbox id, which survives rewrites and moves) keeps its
 * date, so saving details into it doesn't make it look newly added.
 */
function keepAdded(known: FileEntry[], incoming: FileEntry[]): FileEntry[] {
  const byId = new Map(known.map((f) => [f.id, f]));
  return incoming.map((f) => {
    const was = byId.get(f.id);
    const added = was ? (was.added ?? was.modified) : (f.added ?? f.modified);
    return f.added === added ? f : { ...f, added };
  });
}

export function applyScan(files: FileEntry[], result: ScanResult): FileEntry[] {
  if (result.files) {
    const others = files.filter((f) => f.root !== result.root);
    return [...others, ...keepAdded(files, result.files)];
  }
  let next = files;
  if (result.removedPaths?.length) {
    const gone = result.removedPaths;
    next = next.filter((f) => f.root !== result.root || !gone.some((p) => f.pathLower === p || f.pathLower.startsWith(`${p}/`)));
  }
  if (result.added?.length) {
    const ids = new Set(result.added.map((f) => f.id));
    const paths = new Set(result.added.map((f) => f.pathLower));
    next = [...next.filter((f) => !ids.has(f.id) && !paths.has(f.pathLower)), ...keepAdded(files, result.added)];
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
