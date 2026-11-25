/**
 * A small Dropbox API v2 client for the browser: RPC calls, downloads (with
 * HTTP ranges and progress), uploads, token refresh and polite retries.
 */
import { AuthError, getAppKey, loadTokens, refreshTokens, saveTokens, type DropboxTokens } from './auth';

/** A new access token from the Longbox account that keeps this connection; signed out or unlinked is an AuthError. */
async function accountTokens(tokens: DropboxTokens): Promise<DropboxTokens> {
  const { dropboxToken, AccountError } = await import('../account/client');
  try {
    const t = await dropboxToken();
    const next: DropboxTokens = { ...tokens, accessToken: t.accessToken, expiresAt: t.expiresAt, accountId: t.accountId };
    saveTokens(next);
    return next;
  } catch (err) {
    if (err instanceof AccountError && !err.transient) {
      throw new AuthError(err.signedOut ? 'Sign in to your Longbox account again.' : `${err.message}`);
    }
    throw err;
  }
}

const API = 'https://api.dropboxapi.com/2';
const CONTENT = 'https://content.dropboxapi.com/2';

export class DropboxError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly summary: string = '',
  ) {
    super(message);
  }
  get isNotFound(): boolean {
    return this.status === 409 && /not_found/.test(this.summary);
  }
  get isConflict(): boolean {
    return this.status === 409 && /conflict/.test(this.summary);
  }
  get isReset(): boolean {
    return this.status === 409 && /reset/.test(this.summary);
  }
}

export interface DbxFileMetadata {
  '.tag': 'file';
  id: string;
  name: string;
  path_display: string;
  path_lower: string;
  size: number;
  rev: string;
  content_hash?: string;
  server_modified: string;
  is_downloadable?: boolean;
}

export interface DbxFolderMetadata {
  '.tag': 'folder';
  id: string;
  name: string;
  path_display: string;
  path_lower: string;
}

export interface DbxDeletedMetadata {
  '.tag': 'deleted';
  name: string;
  path_display: string;
  path_lower: string;
}

export type DbxMetadata = DbxFileMetadata | DbxFolderMetadata | DbxDeletedMetadata;

export interface DbxAccount {
  account_id: string;
  name: { display_name: string };
  email: string;
}

/** Dropbox-API-Arg has to be ASCII, so escape everything else. */
export function httpHeaderSafeJson(args: unknown): string {
  return JSON.stringify(args).replace(/[\u007f-￿]/g, (c) => `\\u${`000${c.charCodeAt(0).toString(16)}`.slice(-4)}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface DownloadOptions {
  /** [start, endExclusive) */
  range?: [number, number];
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
  expectedSize?: number;
}

export class DropboxClient {
  private tokens: DropboxTokens | null = loadTokens();
  private refreshing: Promise<DropboxTokens> | null = null;
  /** Called when the session can't be recovered and the user must sign in again, with why. */
  onSignedOut: ((reason: string) => void) | null = null;

  get signedIn(): boolean {
    return this.tokens != null;
  }

  /** The connected Dropbox account's id, when sign-in reported it. */
  get accountId(): string | null {
    return this.tokens?.accountId ?? null;
  }

  setTokens(tokens: DropboxTokens | null) {
    this.tokens = tokens;
    saveTokens(tokens);
  }

  /** The Longbox account keeps this connection (see lib/account). */
  get viaAccount(): boolean {
    return !!this.tokens?.viaAccount;
  }

  async accessToken(force = false): Promise<string> {
    if (!this.tokens) throw new AuthError('Not connected to Dropbox.');
    if (!force && Date.now() < this.tokens.expiresAt) return this.tokens.accessToken;
    if (!this.refreshing) {
      const appKey = getAppKey();
      if (!this.tokens.viaAccount && !appKey) throw new AuthError('The Dropbox app key is missing.');
      this.refreshing = (this.tokens.viaAccount ? accountTokens(this.tokens) : refreshTokens(this.tokens, appKey!))
        .then((t) => {
          this.tokens = t;
          return t;
        })
        .catch((err) => {
          if (err instanceof AuthError) {
            this.setTokens(null);
            this.onSignedOut?.(err.message);
          }
          throw err;
        })
        .finally(() => {
          this.refreshing = null;
        });
    }
    return (await this.refreshing).accessToken;
  }

  /** Fetch with auth, one forced token refresh on 401, and backoff on 429/5xx/network errors. */
  private async send(build: (token: string) => Promise<Response>, signal?: AbortSignal): Promise<Response> {
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await build(await this.accessToken());
      } catch (err) {
        if (signal?.aborted || err instanceof AuthError || attempt >= 3) throw err;
        await sleep(600 * 2 ** attempt);
        continue;
      }
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        await this.accessToken(true);
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        const retryAfter = parseFloat(res.headers.get('Retry-After') ?? '');
        await sleep(Number.isFinite(retryAfter) ? retryAfter * 1000 : 800 * 2 ** attempt);
        continue;
      }
      if (!res.ok && res.status !== 206) throw await toError(res);
      return res;
    }
  }

  async rpc<T>(endpoint: string, args: unknown = null): Promise<T> {
    const res = await this.send((token) =>
      fetch(`${API}/${endpoint}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, ...(args == null ? {} : { 'Content-Type': 'application/json' }) },
        body: args == null ? undefined : JSON.stringify(args),
      }),
    );
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  async download(path: string, opts: DownloadOptions = {}): Promise<{ bytes: Uint8Array; meta: DbxFileMetadata | null }> {
    const res = await this.send(
      (token) =>
        fetch(`${CONTENT}/files/download`, {
          method: 'POST',
          signal: opts.signal,
          headers: {
            Authorization: `Bearer ${token}`,
            'Dropbox-API-Arg': httpHeaderSafeJson({ path }),
            ...(opts.range ? { Range: `bytes=${opts.range[0]}-${opts.range[1] - 1}` } : {}),
          },
        }),
      opts.signal,
    );
    let meta: DbxFileMetadata | null = null;
    const header = res.headers.get('Dropbox-API-Result');
    if (header) {
      try {
        meta = JSON.parse(header) as DbxFileMetadata;
      } catch {
        meta = null;
      }
    }
    const lengthHeader = parseInt(res.headers.get('Content-Length') ?? '', 10);
    const total = Number.isFinite(lengthHeader) ? lengthHeader : opts.range ? opts.range[1] - opts.range[0] : (opts.expectedSize ?? meta?.size ?? 0);
    let bytes = await readBody(res, total, opts.onProgress);
    // A server that ignored the Range header sent the whole file: cut out what was asked for.
    if (opts.range && res.status === 200 && bytes.byteLength > opts.range[1] - opts.range[0]) {
      bytes = bytes.slice(opts.range[0], opts.range[1]);
    }
    return { bytes, meta };
  }

  async upload(path: string, data: Blob | Uint8Array | string, mode: 'overwrite' | 'add' | { rev: string } = 'overwrite'): Promise<DbxFileMetadata> {
    const body: BodyInit = typeof data === 'string' ? new Blob([data], { type: 'application/octet-stream' }) : data instanceof Blob ? data : new Blob([data as BlobPart]);
    const modeArg = typeof mode === 'string' ? mode : { '.tag': 'update', update: mode.rev };
    const res = await this.send((token) =>
      fetch(`${CONTENT}/files/upload`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': httpHeaderSafeJson({ path, mode: modeArg, autorename: false, mute: true, strict_conflict: true }),
        },
        body,
      }),
    );
    return (await res.json()) as DbxFileMetadata;
  }

  /**
   * Upload a file of any size: in one request up to 140 MB (Dropbox takes at
   * most 150 MB that way), otherwise in 64 MB pieces through an upload
   * session. `mode` works as for upload.
   */
  async uploadFile(path: string, data: Uint8Array, mode: 'overwrite' | 'add' | { rev: string } = 'overwrite'): Promise<DbxFileMetadata> {
    const SINGLE = 140 * 1024 * 1024;
    const CHUNK = 64 * 1024 * 1024;
    if (data.byteLength <= SINGLE) return this.upload(path, data, mode);
    const content = (endpoint: string, args: unknown, body: Uint8Array) =>
      this.send((token) =>
        fetch(`${CONTENT}/${endpoint}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': httpHeaderSafeJson(args) },
          body: new Blob([body as BlobPart]),
        }),
      );
    const started = (await (await content('files/upload_session/start', { close: false }, data.subarray(0, CHUNK))).json()) as { session_id: string };
    let offset = CHUNK;
    while (data.byteLength - offset > CHUNK) {
      await content('files/upload_session/append_v2', { cursor: { session_id: started.session_id, offset }, close: false }, data.subarray(offset, offset + CHUNK));
      offset += CHUNK;
    }
    const modeArg = typeof mode === 'string' ? mode : { '.tag': 'update', update: mode.rev };
    const res = await content(
      'files/upload_session/finish',
      { cursor: { session_id: started.session_id, offset }, commit: { path, mode: modeArg, autorename: false, mute: true, strict_conflict: true } },
      data.subarray(offset),
    );
    return (await res.json()) as DbxFileMetadata;
  }

  async getMetadata(path: string): Promise<DbxMetadata | null> {
    try {
      return await this.rpc<DbxMetadata>('files/get_metadata', { path });
    } catch (err) {
      if (err instanceof DropboxError && err.isNotFound) return null;
      throw err;
    }
  }

  /** Delete a file: only ever one of Longbox's own (an old backup). Already gone is fine. */
  async deleteFile(path: string): Promise<void> {
    try {
      await this.rpc('files/delete_v2', { path });
    } catch (err) {
      if (err instanceof DropboxError && err.isNotFound) return;
      throw err;
    }
  }

  async account(): Promise<DbxAccount> {
    return this.rpc<DbxAccount>('users/get_current_account');
  }

  /** Every entry under a folder, following pagination. */
  async listFolder(path: string, recursive: boolean, onPage?: (count: number) => void): Promise<{ entries: DbxMetadata[]; cursor: string }> {
    let page = await this.rpc<{ entries: DbxMetadata[]; cursor: string; has_more: boolean }>('files/list_folder', {
      path: path === '/' ? '' : path,
      recursive,
      include_deleted: false,
      include_non_downloadable_files: false,
      limit: 2000,
    });
    const entries = [...page.entries];
    onPage?.(entries.length);
    while (page.has_more) {
      page = await this.rpc('files/list_folder/continue', { cursor: page.cursor });
      entries.push(...page.entries);
      onPage?.(entries.length);
    }
    return { entries, cursor: page.cursor };
  }

  async listFolderContinue(cursor: string, onPage?: (count: number) => void): Promise<{ entries: DbxMetadata[]; cursor: string }> {
    const entries: DbxMetadata[] = [];
    let page: { entries: DbxMetadata[]; cursor: string; has_more: boolean };
    do {
      page = await this.rpc('files/list_folder/continue', { cursor });
      entries.push(...page.entries);
      cursor = page.cursor;
      onPage?.(entries.length);
    } while (page.has_more);
    return { entries, cursor };
  }

  /** Thumbnails for up to 25 image files in one request. Missing ones come back null. */
  async thumbnailBatch(paths: string[]): Promise<Array<Blob | null>> {
    const res = await this.send((token) =>
      fetch(`${CONTENT}/files/get_thumbnail_batch`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entries: paths.map((path) => ({ path, format: 'jpeg', size: 'w960h640', mode: 'bestfit' })),
        }),
      }),
    );
    const json = (await res.json()) as { entries: Array<{ '.tag': 'success' | 'failure'; thumbnail?: string }> };
    return json.entries.map((e) => {
      if (e['.tag'] !== 'success' || !e.thumbnail) return null;
      const bin = atob(e.thumbnail);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: 'image/jpeg' });
    });
  }
}

async function toError(res: Response): Promise<DropboxError> {
  let summary = '';
  let message = `Dropbox returned ${res.status}`;
  try {
    const text = await res.text();
    try {
      const json = JSON.parse(text) as { error_summary?: string; error?: unknown };
      summary = json.error_summary ?? '';
      if (summary) message = `Dropbox: ${summary}`;
    } catch {
      if (text) message = `Dropbox: ${text.slice(0, 200)}`;
    }
  } catch {
    /* no body */
  }
  if (res.status === 401) return new DropboxError('Dropbox says this session isn’t authorized. Connect Dropbox again.', 401, summary);
  if (res.status === 403) return new DropboxError('Dropbox refused access. Check the app has the files.content.read permission.', 403, summary);
  return new DropboxError(message, res.status, summary);
}

async function readBody(res: Response, total: number, onProgress?: (loaded: number, total: number) => void): Promise<Uint8Array> {
  if (!res.body || !onProgress) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  let buf = new Uint8Array(total > 0 ? total : 1024 * 1024);
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.byteLength > buf.byteLength) {
      const bigger = new Uint8Array(Math.max(buf.byteLength * 2, loaded + value.byteLength));
      bigger.set(buf.subarray(0, loaded));
      buf = bigger;
    }
    buf.set(value, loaded);
    loaded += value.byteLength;
    onProgress(loaded, total || loaded);
  }
  return loaded === buf.byteLength ? buf : buf.slice(0, loaded);
}

export const dropbox = new DropboxClient();
