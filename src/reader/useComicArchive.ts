import { useCallback, useEffect, useRef, useState } from 'react';
import { readerArchive } from '../lib/archive/client';
import { headOf } from '../lib/bigBlob';
import { parseComicInfo } from '../lib/comicInfo';
import { coverNeedsFixing, META_VERSION, settleCover } from '../lib/covers';
import { dropbox } from '../lib/dropbox/api';
import { cacheArchive, getCachedArchive } from '../lib/storage';
import type { FileEntry } from '../lib/types';
import { useStore } from '../store/store';
import { phoneLike } from '../lib/device';
import { getOfflineArchive } from '../lib/offline';
import { detectFormat, DETECT_BYTES } from '../lib/archive/detect';
import type { PdfReading } from '../lib/archive/pdf';
import { asksFirst, openComic, openFailure } from './openComic';
import { joinPrefetch } from './prefetch';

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
  /** The open comic's format, for telling whether its cover may have come from another page. */
  const format = useRef<string>('');
  /** A PDF is drawn here on the page by PDF.js, not in the reader's worker. */
  const pdf = useRef<{ id: string; reading: PdfReading } | null>(null);
  const requestRef = useRef<((index: number) => Promise<LoadedPage> | null) | null>(null);

  useEffect(() => {
    if (!file) return;
    if (asksFirst(file, confirmedFor, phoneLike())) {
      setStatus({ phase: 'confirm', size: file.size });
      return;
    }
    const id = `${file.id}:${Date.now()}`;
    session.current = id;
    const abort = new AbortController();
    loaded.current = new Map();
    pending.current = new Map();
    format.current = '';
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
        const result = await openComic(
          file,
          {
            // A copy kept for offline reading first, then one kept from recent reading.
            cached: async (hash) => (await getOfflineArchive(hash)) ?? getCachedArchive(hash),
            download: async (fileId, o) => {
              // Fetched ahead and still on its way: wait for that rather than download it twice.
              const ahead = joinPrefetch(file.hash, o.onProgress, o.signal);
              const bytes = ahead ? await ahead : null;
              if (bytes) return { bytes, kept: true };
              return dropbox.download(fileId, o);
            },
            keep: cacheArchive,
            open: async (data) => {
              if (detectFormat(await headOf(data, DETECT_BYTES)) !== 'pdf') return readerArchive.open(id, data);
              const { readPdf } = await import('../lib/archive/pdf');
              const reading = await readPdf(data);
              if (!live) {
                reading.close();
                return { format: 'pdf' as const, pages: reading.pages, comicInfoXml: null };
              }
              pdf.current = { id, reading };
              return { format: 'pdf' as const, pages: reading.pages, comicInfoXml: null };
            },
          },
          { signal: abort.signal, budgetMB, live: () => live, onStep: setStatus },
        );
        if (!result) return;
        format.current = result.format;
        setPageCount(result.pages.length);
        setPages(new Array(result.pages.length).fill(null));
        if (result.comicInfoXml) {
          recordMeta(file.hash, { v: META_VERSION, info: parseComicInfo(result.comicInfoXml), pages: result.pages.length, scannedAt: Date.now() });
        } else {
          const meta = useStore.getState().meta.comics[file.hash];
          if (!meta || meta.pages !== result.pages.length) recordMeta(file.hash, { ...(meta ?? { v: META_VERSION, info: null }), pages: result.pages.length, scannedAt: Date.now() });
        }
        setStatus({ phase: 'ready' });
        // A cover that may have come from another page: the first page puts it right, wherever you start reading.
        if (result.pages.length && coverNeedsFixing(file.hash, result.format, result.pages[0])) void requestRef.current?.(0)?.catch(() => undefined);
      } catch (err) {
        if (live) setStatus({ phase: 'error', message: openFailure(err) });
      }
    })();

    return () => {
      live = false;
      abort.abort();
      unlisten();
      if (pdf.current?.id === id) {
        pdf.current.reading.close();
        pdf.current = null;
      } else void readerArchive.close(id);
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
      const drawn = pdf.current?.id === id ? pdf.current.reading.page(index).then((r) => ({ ...r, index })) : readerArchive.page(id, index);
      const p = drawn.then((r) => {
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
        // The first page makes the cover when there's none, and puts it right when it came from another page.
        if (index === 0) void settleCover(file, r, format.current).catch(() => undefined);
        return page;
      });
      p.catch(() => pending.current.delete(index));
      pending.current.set(index, p);
      return p;
    },
    [file],
  );

  requestRef.current = requestPage;

  /** Open a huge comic on a phone after all. */
  const confirmOpen = useCallback(() => {
    if (file) setConfirmedFor(file.id);
  }, [file]);

  return { status, pageCount, pages, requestPage, extract, confirmOpen };
}
