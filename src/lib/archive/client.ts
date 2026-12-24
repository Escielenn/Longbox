/** Main-thread handle on an archive worker. */
import type { RarWant } from './peek';
import type { OpenResult, PageResult, ThumbResult, WorkerEvent, WorkerRequest, WorkerResponse } from '../../workers/protocol';
import type { ComicData } from '../bigBlob';
import type { WholeCover } from './whole';

export class ArchiveWorkerError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export class ArchiveClient {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private listeners = new Map<string, (ev: WorkerEvent) => void>();

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('../../workers/archive.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (msg.type === 'event') {
        this.listeners.get(msg.session)?.(msg);
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.type === 'result') p.resolve(msg.value);
      else p.reject(new ArchiveWorkerError(msg.error.message, msg.error.code));
    };
    worker.onerror = (ev) => {
      const err = new ArchiveWorkerError(ev.message || 'The archive worker stopped unexpectedly.', 'worker');
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      this.worker = null;
    };
    this.worker = worker;
    return worker;
  }

  private call<T>(msg: DistributiveOmit<WorkerRequest, 'id'>, transfer: Transferable[] = []): Promise<T> {
    const id = ++this.seq;
    const worker = this.ensure();
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      worker.postMessage({ ...msg, id } as WorkerRequest, transfer);
    });
  }

  listen(session: string, cb: (ev: WorkerEvent) => void): () => void {
    this.listeners.set(session, cb);
    return () => {
      if (this.listeners.get(session) === cb) this.listeners.delete(session);
    };
  }

  /** Hands the archive to the worker (a buffer is transferred, not copied; a Blob goes by reference). */
  open(session: string, data: ComicData): Promise<OpenResult> {
    return this.call<OpenResult>({ type: 'open', session, data }, data instanceof Blob ? [] : [data]);
  }

  page(session: string, index: number): Promise<PageResult> {
    return this.call<PageResult>({ type: 'page', session, index });
  }

  close(session: string): Promise<boolean> {
    this.listeners.delete(session);
    if (!this.worker) return Promise.resolve(true);
    return this.call<boolean>({ type: 'close', session });
  }

  rarFirst(data: ArrayBuffer, want: RarWant = 'image'): Promise<{ name: string; bytes: Uint8Array } | null> {
    return this.call({ type: 'rarFirst', data, want }, [data]);
  }

  thumb(bytes: Uint8Array, mime: string, maxWidth: number): Promise<ThumbResult> {
    const copy = bytes.slice().buffer;
    return this.call<ThumbResult>({ type: 'thumb', bytes: copy, mime, maxWidth }, [copy]);
  }

  /** The first page of a whole archive (the buffer is transferred). */
  cover(data: ArrayBuffer): Promise<WholeCover> {
    return this.call<WholeCover>({ type: 'cover', data }, [data]);
  }

  /** Stop the worker and free its memory. The next call starts a fresh one. */
  terminate(): void {
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    const err = new ArchiveWorkerError('The archive worker was stopped.', 'worker');
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }
}

/** One worker for the reader, one for background cover work, so neither waits on the other. */
export const readerArchive = new ArchiveClient();
export const backgroundArchive = new ArchiveClient();
