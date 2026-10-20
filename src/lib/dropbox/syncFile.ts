import { isNewerVersion } from '../merge';
import { dropbox, DropboxError } from './api';

/** The copy in Dropbox was written by a newer Longbox; this one won't save over it. */
export class NewerVersionError extends Error {
  constructor(
    readonly path: string,
    readonly version: number,
  ) {
    super('Longbox was updated on another device. Reload this page to update it too; your changes here are kept until then.');
    this.name = 'NewerVersionError';
  }
}

/**
 * A JSON file in Dropbox edited from several devices. Saves are conditional
 * on the revision we last saw; if another device saved in between, the
 * remote copy is fetched, merged and the save retried.
 */
export class SyncedJsonFile<T extends { version: number }> {
  rev: string | null = null;
  /** The format version of a newer Longbox's copy seen in Dropbox, which this copy mustn't overwrite. */
  newer: number | null = null;
  /** How big the Dropbox copy was when last downloaded, saved or looked at, in bytes (null: not known yet, or no file). */
  size: number | null = null;
  /** Dropbox had no such file when last asked. */
  private absent = false;

  constructor(
    readonly path: string,
    private readonly validate: (x: unknown) => x is T,
  ) {}

  async fetch(): Promise<T | null> {
    try {
      const { bytes, meta } = await dropbox.download(this.path);
      this.absent = false;
      this.size = bytes.byteLength;
      if (meta?.rev) {
        this.rev = meta.rev;
      } else {
        const m = await dropbox.getMetadata(this.path);
        this.rev = m && m['.tag'] === 'file' ? m.rev : null;
      }
      const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
      // Checked before the shape: a newer format may not look like this one at all.
      this.newer = isNewerVersion(parsed as { version?: unknown }) ? (parsed as { version: number }).version : null;
      return this.validate(parsed) ? parsed : null;
    } catch (err) {
      if (err instanceof DropboxError && err.isNotFound) {
        this.rev = null;
        this.newer = null;
        this.absent = true;
        this.size = null;
        return null;
      }
      if (err instanceof SyntaxError) return null;
      throw err;
    }
  }

  /**
   * Like fetch, but only downloads when the file changed since this page last
   * saw it: coming back to the tab costs one small lookup per file instead of
   * downloading all three (metadata.json runs to megabytes).
   */
  async fetchIfChanged(): Promise<T | null | 'unchanged'> {
    if (this.rev || this.absent) {
      const m = await dropbox.getMetadata(this.path);
      if (this.rev && m && m['.tag'] === 'file' && m.rev === this.rev) {
        this.size = m.size ?? this.size;
        return 'unchanged';
      }
      // Still not there (no reading lists made anywhere yet, say): nothing to download.
      if (this.absent && !this.rev && !m) return 'unchanged';
    }
    return this.fetch();
  }

  /** Save, merging with whatever another device wrote meanwhile. Resolves with what was written. */
  async save(data: T, merge: (local: T, remote: T) => T): Promise<T> {
    if (this.newer) throw new NewerVersionError(this.path, this.newer);
    let current = data;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const body = JSON.stringify(current);
        const meta = await dropbox.upload(this.path, body, this.rev ? { rev: this.rev } : 'add');
        this.rev = meta.rev;
        this.absent = false;
        this.size = meta.size ?? new TextEncoder().encode(body).length;
        return current;
      } catch (err) {
        if (err instanceof DropboxError && err.isConflict) {
          const remote = await this.fetch();
          if (this.newer) throw new NewerVersionError(this.path, this.newer);
          if (remote) current = merge(current, remote);
          continue;
        }
        throw err;
      }
    }
    throw new Error(`Couldn’t save ${this.path}: it kept changing on another device.`);
  }

  /** Forget what was seen of the Dropbox copy (another account connected). */
  reset(): void {
    this.rev = null;
    this.newer = null;
    this.absent = false;
    this.size = null;
  }
}
