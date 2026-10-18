import { dropbox, DropboxError } from './api';

/**
 * A JSON file in Dropbox edited from several devices. Saves are conditional
 * on the revision we last saw; if another device saved in between, the
 * remote copy is fetched, merged and the save retried.
 */
export class SyncedJsonFile<T> {
  rev: string | null = null;

  constructor(
    readonly path: string,
    private readonly validate: (x: unknown) => x is T,
  ) {}

  async fetch(): Promise<T | null> {
    try {
      const { bytes, meta } = await dropbox.download(this.path);
      if (meta?.rev) {
        this.rev = meta.rev;
      } else {
        const m = await dropbox.getMetadata(this.path);
        this.rev = m && m['.tag'] === 'file' ? m.rev : null;
      }
      const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
      return this.validate(parsed) ? parsed : null;
    } catch (err) {
      if (err instanceof DropboxError && err.isNotFound) {
        this.rev = null;
        return null;
      }
      if (err instanceof SyntaxError) return null;
      throw err;
    }
  }

  /** Save, merging with whatever another device wrote meanwhile. Resolves with what was written. */
  async save(data: T, merge: (local: T, remote: T) => T): Promise<T> {
    let current = data;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const meta = await dropbox.upload(this.path, JSON.stringify(current), this.rev ? { rev: this.rev } : 'add');
        this.rev = meta.rev;
        return current;
      } catch (err) {
        if (err instanceof DropboxError && err.isConflict) {
          const remote = await this.fetch();
          if (remote) current = merge(current, remote);
          continue;
        }
        throw err;
      }
    }
    throw new Error(`Couldn’t save ${this.path}: it kept changing on another device.`);
  }
}
