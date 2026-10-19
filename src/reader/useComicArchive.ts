import { useCallback, useEffect, useRef, useState } from 'react';
import { readerArchive } from '../lib/archive/client';
import { parseComicInfo } from '../lib/comicInfo';
import { coverFailed, coverUrl, hasLocalCover, META_VERSION, storeCover } from '../lib/covers';
import { dropbox } from '../lib/dropbox/api';
import { cacheArchive, getCachedArchive } from '../lib/storage';
import type { FileEntry } from '../lib/types';
import { useStore } from '../store/store';

export interface LoadedPage {
  index: number;
  url: string;
  width: number;
  height: number;
}

export type ArchiveStatus =
  | { phase: 'confirm'; size: number }
  | { phase: 'downloading'; loaded: number; total: number }
  | { phase: 'opening' }
  | { phase: 'ready' }
  | { phase: 'error'; message: string };

/** Over this, opening a comic on a phone asks first: unpacking it can take more memory than a phone tab gets. */
export const PHONE_CONFIRM_BYTES = 200 * 1024 * 1024;

/** A phone (or a small, low-memory tablet), where a huge comic can close the tab. */
function phoneLike(): boolean {
  if (typeof matchMedia !== 'function' || typeof window === 'undefined') return false;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const small = Math.min(window.screen?.width ?? 0, window.screen?.height ?? 0) < 820;
  const lowMemory = ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4;
  return coarse && (small || lowMemory);
}

/**
 * Downloads a comic (or takes it from this device's cache), opens it in the
 * reader worker and hands out pages as object URLs, loading them on demand.
 */
export function useComicArchive(file: FileEntry | null) {
  const [status, setStatus] = useState<ArchiveStatus>({ phase: 'opening' });
  const [pageCount, setPageCount] = useState(0);
  const [pages, setPages] = useState<Array<LoadedPage | null>>([]);
  const session = useRef<string | null>(null);
  const loaded = useRef(new Map<number, LoadedPage>());
  const pending = useRef(new Map<number, Promise<LoadedPage>>());
  const urls = useRef<string[]>([]);
  const [extract, setExtract] = useState<{ done: number; total: number } | null>(null);
  const recordMeta = useStore((s) => s.recordMeta);
  const budgetMB = useStore((s) => s.local.archiveCacheMB);
  const [confirmedFor, setConfirmedFor] = useState<string | null>(null);

  useEffect(() => {
    if (!file) return;
    if (file.size > PHONE_CONFIRM_BYTES && confirmedFor !== file.id && phoneLike()) {
      setStatus({ phase: 'confirm', size: file.size });
      return;
    }
    const id = `${file.id}:${Date.now()}`;
    session.current = id;
    const abort = new AbortController();
    loaded.current = new Map();
    pending.current = new Map();
    setPages([]);
    setPageCount(0);
    setExtract(null);
    let live = true;

    const unlisten = readerArchive.listen(id, (ev) => {
      if (!live) return;
      if (ev.event === 'progress') setExtract({ done: ev.extracted, total: ev.total });
      if (ev.event === 'comicinfo') recordMeta(file.hash, { v: META_VERSION, info: parseComicInfo(ev.xml), scannedAt: Date.now() });
      if (ev.event === 'error') setStatus({ phase: 'error', message: ev.error.message });
    });

    (async () => {
      try {
        let data = await getCachedArchive(file.hash);
        if (!data) {
          setStatus({ phase: 'downloading', loaded: 0, total: file.size });
          const { bytes } = await dropbox.download(file.id, {
            signal: abort.signal,
            expectedSize: file.size,
            onProgress: (l, t) => live && setStatus({ phase: 'downloading', loaded: l, total: t || file.size }),
          });
          data = bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : bytes.slice().buffer;
          // Copy into a Blob before the bytes are handed (and detached) to the worker.
          void cacheArchive(file.hash, new Blob([data]), budgetMB * 1024 * 1024);
        }
        if (!live) return;
        setStatus({ phase: 'opening' });
        const result = await readerArchive.open(id, data);
        if (!live) return;
        setPageCount(result.pages.length);
        setPages(new Array(result.pages.length).fill(null));
        if (result.comicInfoXml) {
          recordMeta(file.hash, { v: META_VERSION, info: parseComicInfo(result.comicInfoXml), pages: result.pages.length, scannedAt: Date.now() });
        } else {
          const meta = useStore.getState().meta.comics[file.hash];
          if (!meta || meta.pages !== result.pages.length) recordMeta(file.hash, { ...(meta ?? { v: META_VERSION, info: null }), pages: result.pages.length, scannedAt: Date.now() });
        }
        setStatus({ phase: 'ready' });
      } catch (err) {
        if (!live) return;
        const message = (err as Error).name === 'AbortError' ? 'Download cancelled.' : (err as Error).message || 'This comic couldn’t be opened.';
        setStatus({ phase: 'error', message });
      }
    })();

    return () => {
      live = false;
      abort.abort();
      unlisten();
      void readerArchive.close(id);
      for (const u of urls.current) URL.revokeObjectURL(u);
      urls.current = [];
      if (session.current === id) session.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file?.id, file?.hash, confirmedFor]);

  const requestPage = useCallback(
    (index: number): Promise<LoadedPage> | null => {
      const id = session.current;
      if (!id || !file || index < 0) return null;
      const have = loaded.current.get(index);
      if (have) return Promise.resolve(have);
      const inflight = pending.current.get(index);
      if (inflight) return inflight;
      const p = readerArchive.page(id, index).then(async (r) => {
        const url = URL.createObjectURL(r.blob);
        urls.current.push(url);
        const page: LoadedPage = { index, url, width: r.width, height: r.height };
        if (session.current === id) {
          loaded.current.set(index, page);
          setPages((prev) => {
            if (index >= prev.length) return prev;
            const next = prev.slice();
            next[index] = page;
            return next;
          });
        }
        pending.current.delete(index);
        if (index === 0 && (coverFailed(file.hash) || !coverUrl(file.hash)) && !(await hasLocalCover(file.hash))) {
          void r.blob.arrayBuffer().then((ab) => storeCover(file.hash, new Uint8Array(ab), r.mime)).catch(() => undefined);
        }
        return page;
      });
      p.catch(() => pending.current.delete(index));
      pending.current.set(index, p);
      return p;
    },
    [file],
  );

  /** Open a huge comic on a phone after all. */
  const confirmOpen = useCallback(() => {
    if (file) setConfirmedFor(file.id);
  }, [file]);

  return { status, pageCount, pages, requestPage, extract, confirmOpen };
}
