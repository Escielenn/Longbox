/**
 * Your notes in Dropbox, in 16 files (annotations/notes-0.json to
 * notes-f.json) by the first character of each note's id, so a save sends
 * only the part that changed. A part with no notes yet isn't written.
 *
 * Every fetch starts with one listing of the folder and downloads only the
 * parts that are there and changed, so someone who never writes a note
 * costs one small request.
 */
import { ANNOTATION_PARTS, annotationsHaveNews, isSyncedAnnotations, joinAnnotations, mergeAnnotations, splitAnnotations } from '../annotations';
import type { SyncedAnnotations } from '../types';
import { dropbox, DropboxError } from './api';
import { NewerVersionError, SyncedJsonFile } from './syncFile';

export class AnnotationFiles {
  private readonly parts = new Map<string, SyncedJsonFile<SyncedAnnotations>>();
  /** Each part as Dropbox last had it (null: not there). */
  private readonly seen = new Map<string, SyncedAnnotations | null>();

  constructor(readonly dir: string) {
    for (const k of ANNOTATION_PARTS) this.parts.set(k, new SyncedJsonFile<SyncedAnnotations>(`${dir}/notes-${k}.json`, isSyncedAnnotations));
  }

  get newer(): number | null {
    for (const f of this.parts.values()) if (f.newer) return f.newer;
    return null;
  }

  /** How big the parts are in all, in bytes (null: none seen). */
  get size(): number | null {
    let total: number | null = null;
    for (const f of this.parts.values()) if (f.size != null) total = (total ?? 0) + f.size;
    return total;
  }

  private joined(): SyncedAnnotations {
    return joinAnnotations(ANNOTATION_PARTS.map((k) => this.seen.get(k)));
  }

  /** The parts that are in Dropbox at a revision this page hasn't seen. */
  private async changedParts(): Promise<string[]> {
    let revs: Map<string, string>;
    try {
      const { entries } = await dropbox.listFolder(this.dir, false);
      revs = new Map(entries.filter((e) => e['.tag'] === 'file').map((e) => [e.name.toLowerCase(), (e as { rev: string }).rev]));
    } catch (err) {
      if (!(err instanceof DropboxError && err.isNotFound)) throw err;
      revs = new Map();
    }
    const changed: string[] = [];
    for (const [k, f] of this.parts) {
      const rev = revs.get(`notes-${k}.json`) ?? null;
      if (rev === f.rev) continue;
      if (rev == null) {
        // Gone from Dropbox (or never there): nothing to download.
        f.reset();
        this.seen.set(k, null);
        continue;
      }
      changed.push(k);
    }
    return changed;
  }

  /** Fetch the parts that changed and put them all together; 'unchanged' when none did. */
  async fetch(): Promise<SyncedAnnotations | 'unchanged'> {
    const first = this.seen.size === 0;
    const which = await this.changedParts();
    if (!which.length && !first) return 'unchanged';
    const got = await Promise.all(which.map((k) => this.parts.get(k)!.fetch()));
    which.forEach((k, i) => this.seen.set(k, got[i]));
    return this.joined();
  }

  /** Save the parts this device knows something new for, one at a time. Resolves with every part as Dropbox now has it. */
  async save(local: SyncedAnnotations): Promise<SyncedAnnotations> {
    const newer = this.newer;
    if (newer) throw new NewerVersionError(`${this.dir}/`, newer);
    const split = splitAnnotations(local);
    for (const k of ANNOTATION_PARTS) {
      if (!annotationsHaveNews(split[k], this.seen.get(k) ?? null)) continue;
      this.seen.set(k, await this.parts.get(k)!.save(split[k], mergeAnnotations));
    }
    return this.joined();
  }

  reset(): void {
    for (const f of this.parts.values()) f.reset();
    this.seen.clear();
  }
}
