import { describe, expect, it, vi } from 'vitest';
import type { ComicData } from '../lib/bigBlob';
import { asksFirst, openComic, openFailure, PHONE_CONFIRM_BYTES, type LoadStep, type OpenDeps } from './openComic';

const file = { id: 'id:saga1', hash: 'h-saga1', size: 1000 };

function deps(over: Partial<OpenDeps<string>> = {}) {
  const kept: Array<{ hash: string; size: number; budget: number }> = [];
  const d: OpenDeps<string> = {
    cached: vi.fn(async () => null),
    download: vi.fn(async (_id, o) => {
      o.onProgress(400, 1000);
      o.onProgress(1000, 1000);
      return { bytes: new Uint8Array(1000) };
    }),
    keep: vi.fn(async (hash, copy, budget) => void kept.push({ hash, size: copy.size, budget })),
    open: vi.fn(async (data: ComicData) => (data instanceof Blob ? `opened a Blob of ${data.size}` : `opened ${data.byteLength} bytes`)),
    ...over,
  };
  return { d, kept };
}

function run(d: OpenDeps<string>, live: () => boolean = () => true) {
  const steps: LoadStep[] = [];
  const done = openComic(file, d, { signal: new AbortController().signal, budgetMB: 500, live, onStep: (s) => steps.push(s) });
  return { steps, done };
}

describe('opening a comic in the reader (H4)', () => {
  it('opens this device’s copy without downloading it again', async () => {
    const { d } = deps({ cached: vi.fn(async () => new ArrayBuffer(1000)) });
    const { steps, done } = run(d);
    expect(await done).toBe('opened 1000 bytes');
    expect(d.download).not.toHaveBeenCalled();
    expect(d.keep).not.toHaveBeenCalled();
    expect(steps).toEqual([{ phase: 'opening' }]);
  });

  it('downloads with progress, keeps a copy within the space allowed, then opens', async () => {
    const { d, kept } = deps();
    const { steps, done } = run(d);
    expect(await done).toBe('opened 1000 bytes');
    expect(steps).toEqual([
      { phase: 'downloading', loaded: 0, total: 1000 },
      { phase: 'downloading', loaded: 400, total: 1000 },
      { phase: 'downloading', loaded: 1000, total: 1000 },
      { phase: 'opening' },
    ]);
    expect(kept).toEqual([{ hash: 'h-saga1', size: 1000, budget: 500 * 1024 * 1024 }]);
  });

  it('opens a very big comic from a Blob, which a browser can hand to a worker at any size', async () => {
    const { d, kept } = deps();
    const opts = { signal: new AbortController().signal, live: () => true, onStep: () => undefined, bigBytes: 1000 };
    expect(await openComic(file, d, { ...opts, budgetMB: 500 })).toBe('opened a Blob of 1000');
    expect(kept).toHaveLength(1);
    // The same when it's too big to keep.
    expect(await openComic(file, d, { ...opts, budgetMB: 0 })).toBe('opened a Blob of 1000');
    expect(kept).toHaveLength(1);
  });

  it('says what to do when the browser has no room for a very big comic', () => {
    expect(openFailure(new DOMException('The requested file could not be read', 'NotReadableError'))).toMatch(/disk space/);
  });

  it('opens a comic too big for the space allowed without copying it', async () => {
    const { d } = deps({ download: vi.fn(async () => ({ bytes: new Uint8Array(500 * 1024 * 1024 + 1) })) });
    expect(await run(d).done).toBe(`opened ${500 * 1024 * 1024 + 1} bytes`);
    expect(d.keep).not.toHaveBeenCalled();
  });

  it('doesn’t keep a second copy of one fetched ahead', async () => {
    const { d } = deps({ download: vi.fn(async () => ({ bytes: new Uint8Array(1000), kept: true })) });
    expect(await run(d).done).toBe('opened 1000 bytes');
    expect(d.keep).not.toHaveBeenCalled();
  });

  it('keeps a copy of the bytes before the worker takes them', async () => {
    const { d, kept } = deps({
      // The worker takes the buffer over: afterwards it reads as empty.
      open: vi.fn(async (data: ComicData) => {
        structuredClone(data, { transfer: [data as ArrayBuffer] });
        return 'opened';
      }),
    });
    await run(d).done;
    expect(kept[0]?.size).toBe(1000);
  });

  it('measures progress against the file’s size when Dropbox gives no total', async () => {
    const { d } = deps({
      download: vi.fn(async (_id, o) => {
        o.onProgress(250, 0);
        return { bytes: new Uint8Array(1000) };
      }),
    });
    const { steps, done } = run(d);
    await done;
    expect(steps[1]).toEqual({ phase: 'downloading', loaded: 250, total: 1000 });
  });

  it('opens the comic even when keeping a copy fails', async () => {
    const { d } = deps({ keep: vi.fn(async () => Promise.reject(new Error('quota'))) });
    expect(await run(d).done).toBe('opened 1000 bytes');
  });

  it('stops quietly when the reader moves on during the download', async () => {
    let live = true;
    const { d } = deps({
      download: vi.fn(async (_id, o) => {
        live = false; // closed, or another comic chosen
        o.onProgress(500, 1000);
        return { bytes: new Uint8Array(1000) };
      }),
    });
    const { steps, done } = run(d, () => live);
    expect(await done).toBeNull();
    expect(d.open).not.toHaveBeenCalled();
    expect(steps).toEqual([{ phase: 'downloading', loaded: 0, total: 1000 }]);
  });

  it('says a cancelled download was cancelled, and passes on other reasons', () => {
    expect(openFailure(new DOMException('The operation was aborted.', 'AbortError'))).toBe('Download cancelled.');
    expect(openFailure(new Error('This file is a PDF, not a comic archive.'))).toBe('This file is a PDF, not a comic archive.');
    expect(openFailure(new Error(''))).toBe('This comic couldn’t be opened.');
    expect(openFailure(undefined)).toBe('This comic couldn’t be opened.');
  });

  it('asks first only for a huge comic on a phone, and only until you say open', () => {
    const huge = { id: 'id:omnibus', size: PHONE_CONFIRM_BYTES + 1 };
    expect(asksFirst(huge, null, true)).toBe(true);
    expect(asksFirst(huge, 'id:omnibus', true)).toBe(false);
    expect(asksFirst(huge, 'id:other', true)).toBe(true);
    expect(asksFirst(huge, null, false)).toBe(false);
    expect(asksFirst({ id: 'id:small', size: PHONE_CONFIRM_BYTES }, null, true)).toBe(false);
  });
});
