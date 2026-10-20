/**
 * Longbox's metadata in Dropbox, in parts: what it learned about each comic
 * in 16 files, by the first character of the comic's content hash, and what
 * came from ComicVine in one more. A save sends only the parts that changed,
 * not megabytes at a time.
 *
 * Longbox 1.5 kept all of it in one metadata.json. That file is still read
 * when it changes, so what a device not yet updated learns isn't lost, but
 * it's no longer written.
 */
import {
  comicsHaveNews,
  comicVineHasNews,
  isSyncedMeta,
  mergeComicsPart,
  mergeComicVinePart,
  SYNC_VERSION,
  type ComicsPart,
  type ComicVinePart,
} from '../merge';
import type { ComicMeta, SyncedMeta } from '../types';
import { dropbox, DropboxError } from './api';
import { NewerVersionError, SyncedJsonFile } from './syncFile';

/** The 16 parts the comics' records are spread over. */
export const COMIC_PARTS = '0123456789abcdef'.split('');

type ComicsFile = ComicsPart & { version: number };
type ComicVineFile = ComicVinePart & { version: number };

function isObject(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

function hasVersion(x: Record<string, unknown>): boolean {
  return typeof x.version === 'number' && Number.isInteger(x.version) && x.version >= 1;
}

export function isComicsFile(x: unknown): x is ComicsFile {
  return isObject(x) && hasVersion(x) && isObject(x.comics);
}

export function isComicVineFile(x: unknown): x is ComicVineFile {
  return isObject(x) && hasVersion(x) && isObject(x.cv);
}

/** Which part a comic's record goes in: the first character of its content hash. */
export function partOf(hash: string): string {
  const c = hash.charAt(0).toLowerCase();
  if (/^[0-9a-f]$/.test(c)) return c;
  // Not a content hash (only ever in tests): spread evenly all the same.
  let h = 0;
  for (let i = 0; i < hash.length; i++) h = (h * 31 + hash.charCodeAt(i)) >>> 0;
  return COMIC_PARTS[h % 16];
}

/** Two copies of one comics part, merged record by record. */
function mergeComicsFile(local: ComicsFile, remote: ComicsFile): ComicsFile {
  const merged = mergeComicsPart(local, remote);
  // Keep anything a newer version of Longbox wrote that this one doesn't know about.
  const out: ComicsFile = { ...remote, ...local, version: SYNC_VERSION, comics: merged.comics };
  if (merged.pruned) out.pruned = merged.pruned;
  else delete out.pruned;
  return out;
}

/** Two copies of the ComicVine part. */
function mergeComicVineFile(local: ComicVineFile, remote: ComicVineFile): ComicVineFile {
  return { ...remote, ...local, version: SYNC_VERSION, ...mergeComicVinePart(local, remote) };
}

/** One metadata object as the 17 parts it's saved in. */
export function splitMeta(meta: SyncedMeta): { comics: Record<string, ComicsFile>; comicvine: ComicVineFile } {
  const comics: Record<string, ComicsFile> = {};
  for (const k of COMIC_PARTS) comics[k] = { version: SYNC_VERSION, comics: {} };
  for (const [hash, m] of Object.entries(meta.comics)) comics[partOf(hash)].comics[hash] = m;
  for (const [hash, at] of Object.entries(meta.pruned ?? {})) (comics[partOf(hash)].pruned ??= {})[hash] = at;
  return {
    comics,
    comicvine: { version: SYNC_VERSION, cv: meta.cv ?? {}, arcs: meta.arcs ?? {}, cvIssues: meta.cvIssues ?? {} },
  };
}

/** The parts put back together, any of them missing (not in Dropbox yet). */
export function joinMeta(comics: Iterable<ComicsPart | null | undefined>, comicvine: ComicVinePart | null | undefined): SyncedMeta {
  const all: Record<string, ComicMeta> = {};
  let pruned: Record<string, number> | undefined;
  for (const part of comics) {
    if (!part) continue;
    Object.assign(all, part.comics);
    if (part.pruned && Object.keys(part.pruned).length) pruned = Object.assign(pruned ?? {}, part.pruned);
  }
  const out: SyncedMeta = { version: SYNC_VERSION, comics: all, cv: comicvine?.cv ?? {}, arcs: comicvine?.arcs ?? {}, cvIssues: comicvine?.cvIssues ?? {} };
  if (pruned) out.pruned = pruned;
  return out;
}

export class MetaFiles {
  private readonly comics = new Map<string, SyncedJsonFile<ComicsFile>>();
  private readonly comicvine: SyncedJsonFile<ComicVineFile>;
  private readonly legacy: SyncedJsonFile<SyncedMeta>;
  /** Each part as Dropbox last had it (downloaded or saved; null: not there): what a save compares with. */
  private readonly seen = new Map<string, ComicsFile | ComicVineFile | null>();
  /** Every part has been looked for at least once this session. */
  private looked = false;

  constructor(
    readonly dir: string,
    legacyPath: string,
  ) {
    for (const k of COMIC_PARTS) this.comics.set(k, new SyncedJsonFile<ComicsFile>(`${dir}/comics-${k}.json`, isComicsFile));
    this.comicvine = new SyncedJsonFile<ComicVineFile>(`${dir}/comicvine.json`, isComicVineFile);
    this.legacy = new SyncedJsonFile<SyncedMeta>(legacyPath, isSyncedMeta);
  }

  private files(): Array<[string, SyncedJsonFile<ComicsFile> | SyncedJsonFile<ComicVineFile>]> {
    return [...this.comics.entries(), ['comicvine', this.comicvine]];
  }

  /** The format version of a newer Longbox's part in Dropbox, which this one mustn't overwrite. */
  get newer(): number | null {
    for (const [, f] of this.files()) if (f.newer) return f.newer;
    return null;
  }

  /** How big the parts are in all, in bytes (null: none seen yet). */
  get size(): number | null {
    let total: number | null = null;
    for (const [, f] of this.files()) if (f.size != null) total = (total ?? 0) + f.size;
    return total;
  }

  /** The biggest part, in bytes: Dropbox's limit on one upload applies to each. */
  get largest(): number | null {
    let max: number | null = null;
    for (const [, f] of this.files()) if (f.size != null) max = Math.max(max ?? 0, f.size);
    return max;
  }

  /** Every part as last seen, put together. */
  private joined(): SyncedMeta {
    return joinMeta(
      COMIC_PARTS.map((k) => this.seen.get(k) as ComicsFile | null | undefined),
      this.seen.get('comicvine') as ComicVineFile | null | undefined,
    );
  }

  /** Which parts changed in Dropbox since this page last saw them: one listing of the folder. */
  private async changedParts(): Promise<string[]> {
    let revs: Map<string, string>;
    try {
      const { entries } = await dropbox.listFolder(this.dir, false);
      revs = new Map(entries.filter((e) => e['.tag'] === 'file').map((e) => [e.name.toLowerCase(), (e as { rev: string }).rev]));
    } catch (err) {
      if (!(err instanceof DropboxError && err.isNotFound)) throw err;
      revs = new Map();
    }
    return this.files()
      .filter(([, f]) => (revs.get(f.path.slice(f.path.lastIndexOf('/') + 1).toLowerCase()) ?? null) !== f.rev)
      .map(([k]) => k);
  }

  /**
   * Fetch the parts and put them together. `onlyChanged` (coming back to the
   * tab) downloads only the parts that changed since this page last saw them,
   * and says so when none did.
   */
  async fetch(onlyChanged = false): Promise<SyncedMeta | 'unchanged'> {
    const which = onlyChanged && this.looked ? await this.changedParts() : this.files().map(([k]) => k);
    if (!which.length) return 'unchanged';
    const got = await Promise.all(which.map((k) => (k === 'comicvine' ? this.comicvine : this.comics.get(k)!).fetch()));
    which.forEach((k, i) => this.seen.set(k, got[i]));
    this.looked = true;
    return this.joined();
  }

  /**
   * The metadata.json of Longbox 1.5, when it changed since `seenRev` (the
   * revision last merged in): what a device not yet updated learned. Null
   * when there's no such file.
   */
  async fetchLegacy(seenRev: string | undefined): Promise<{ meta: SyncedMeta; rev: string } | 'unchanged' | null> {
    const m = await dropbox.getMetadata(this.legacy.path);
    if (!m || m['.tag'] !== 'file') return null;
    if (m.rev === seenRev) return 'unchanged';
    const meta = await this.legacy.fetch();
    return meta && this.legacy.rev ? { meta, rev: this.legacy.rev } : null;
  }

  /**
   * Save the parts this device knows something new for, one at a time
   * (Dropbox turns away too many writes at once), each merged with whatever
   * another device wrote meanwhile. Resolves with every part as Dropbox now
   * has it, put together.
   */
  async save(local: SyncedMeta): Promise<SyncedMeta> {
    const newer = this.newer;
    if (newer) throw new NewerVersionError(`${this.dir}/`, newer);
    const parts = splitMeta(local);
    // A part not seen yet (saving before Dropbox answered) counts as missing: an empty one isn't written.
    for (const k of COMIC_PARTS) {
      if (!comicsHaveNews(parts.comics[k], (this.seen.get(k) as ComicsFile | null | undefined) ?? null)) continue;
      this.seen.set(k, await this.comics.get(k)!.save(parts.comics[k], mergeComicsFile));
    }
    if (comicVineHasNews(parts.comicvine, (this.seen.get('comicvine') as ComicVineFile | null | undefined) ?? null)) {
      this.seen.set('comicvine', await this.comicvine.save(parts.comicvine, mergeComicVineFile));
    }
    return this.joined();
  }

  /** Forget what was seen in Dropbox (another account connected). */
  reset(): void {
    for (const [, f] of this.files()) f.reset();
    this.legacy.reset();
    this.seen.clear();
    this.looked = false;
  }
}
