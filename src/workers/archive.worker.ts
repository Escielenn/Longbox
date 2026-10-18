/**
 * Opens comic archives off the main thread so pages turn smoothly while a
 * 100 MB CBR is still unpacking. Also makes cover thumbnails.
 */
import wasmUrl from 'node-unrar-js/esm/js/unrar.wasm?url';
import { BufferSource } from '../lib/archive/bytes';
import { detectFormat, isImageName, formatName } from '../lib/archive/detect';
import { sniffImage } from '../lib/archive/imageInfo';
import { decodeXmlBytes, findComicInfo, sortPages } from '../lib/archive/peek';
import { extractFirstFromRar, extractRar, listRar, setUnrarWasmLoader } from '../lib/archive/rar';
import { ArchiveError, readZipDirectory, readZipEntry, type ZipEntry } from '../lib/archive/zip';
import type { WorkerRequest, WorkerResponse, OpenResult, PageResult, ThumbResult } from './protocol';

setUnrarWasmLoader(async () => {
  const res = await fetch(wasmUrl);
  if (!res.ok) throw new Error(`Could not load the RAR decoder (${res.status}).`);
  return res.arrayBuffer();
});

const ctx = self as unknown as Worker;

interface ZipSession {
  kind: 'zip';
  src: BufferSource;
  entries: Map<string, ZipEntry>;
  pages: string[];
}

interface RarSession {
  kind: 'rar';
  pages: string[];
  files: Map<string, Uint8Array>;
  waiters: Map<string, Array<{ resolve: (b: Uint8Array) => void; reject: (e: Error) => void }>>;
  done: boolean;
  error: Error | null;
  cancelled: boolean;
}

const sessions = new Map<string, ZipSession | RarSession>();

function post(msg: WorkerResponse) {
  ctx.postMessage(msg);
}

function errorPayload(err: unknown) {
  if (err instanceof ArchiveError) return { message: err.message, code: err.code };
  return { message: err instanceof Error ? err.message : String(err), code: 'error' };
}

async function open(session: string, data: ArrayBuffer): Promise<OpenResult> {
  close(session);
  const head = new Uint8Array(data, 0, Math.min(16, data.byteLength));
  const format = detectFormat(head);

  if (format === 'zip') {
    const src = new BufferSource(new Uint8Array(data));
    const list = (await readZipDirectory(src)).filter((e) => !e.isDir);
    const entries = new Map(list.map((e) => [e.name, e]));
    const pages = sortPages(list.map((e) => e.name));
    if (!pages.length) throw new ArchiveError('empty', 'This archive has no images in it.');
    sessions.set(session, { kind: 'zip', src, entries, pages });
    const ciName = findComicInfo(list.map((e) => e.name));
    let comicInfoXml: string | null = null;
    if (ciName) {
      try {
        comicInfoXml = decodeXmlBytes(await readZipEntry(src, entries.get(ciName)!));
      } catch {
        comicInfoXml = null;
      }
    }
    return { format, pages, comicInfoXml };
  }

  if (format === 'rar4' || format === 'rar5') {
    const listing = await listRar(data);
    const pages = sortPages(listing.names);
    if (!pages.length) throw new ArchiveError('empty', 'This archive has no images in it.');
    const ciName = findComicInfo(listing.names);
    const s: RarSession = { kind: 'rar', pages, files: new Map(), waiters: new Map(), done: false, error: null, cancelled: false };
    sessions.set(session, s);
    const wanted = new Set(pages);
    let extracted = 0;
    extractRar(
      data,
      (name) => wanted.has(name) || name === ciName,
      ({ name, bytes }) => {
        if (name === ciName) {
          post({ type: 'event', session, event: 'comicinfo', xml: decodeXmlBytes(bytes) });
          return;
        }
        s.files.set(name, bytes);
        for (const w of s.waiters.get(name) ?? []) w.resolve(bytes);
        s.waiters.delete(name);
        extracted++;
        post({ type: 'event', session, event: 'progress', extracted, total: pages.length });
      },
      () => s.cancelled,
    )
      .then(() => {
        s.done = true;
        for (const [name, list] of s.waiters) for (const w of list) w.reject(new Error(`“${name}” wasn’t found in the archive.`));
        s.waiters.clear();
      })
      .catch((err: Error) => {
        s.error = err;
        s.done = true;
        for (const list of s.waiters.values()) for (const w of list) w.reject(err);
        s.waiters.clear();
        if (!s.cancelled) post({ type: 'event', session, event: 'error', error: errorPayload(err) });
      });
    return { format, pages, comicInfoXml: null };
  }

  if (format === '7z') throw new ArchiveError('unsupported-format', 'This is a CB7 (7-Zip) file. Longbox reads CBR and CBZ; converting it to CBZ will make it readable.');
  if (format === 'pdf') throw new ArchiveError('unsupported-format', 'This file is a PDF, not a comic archive.');
  throw new ArchiveError('not-archive', `Longbox doesn’t recognise this file (${formatName(format)}). It may be damaged or still uploading.`);
}

async function getPageBytes(session: string, index: number): Promise<{ name: string; bytes: Uint8Array }> {
  const s = sessions.get(session);
  if (!s) throw new Error('That comic is no longer open.');
  const name = s.pages[index];
  if (name == null) throw new Error(`Page ${index + 1} doesn’t exist.`);
  if (s.kind === 'zip') return { name, bytes: await readZipEntry(s.src, s.entries.get(name)!) };
  const ready = s.files.get(name);
  if (ready) return { name, bytes: ready };
  if (s.error) throw s.error;
  if (s.done) throw new Error(`“${name}” wasn’t found in the archive.`);
  const bytes = await new Promise<Uint8Array>((resolve, reject) => {
    const list = s.waiters.get(name) ?? [];
    list.push({ resolve, reject });
    s.waiters.set(name, list);
  });
  return { name, bytes };
}

async function page(session: string, index: number): Promise<PageResult> {
  const { name, bytes } = await getPageBytes(session, index);
  const info = sniffImage(bytes, name);
  const blob = new Blob([bytes as BlobPart], { type: info.mime });
  return { index, name, blob, mime: info.mime, width: info.width, height: info.height };
}

function close(session: string) {
  const s = sessions.get(session);
  if (!s) return;
  if (s.kind === 'rar') {
    s.cancelled = true;
    for (const list of s.waiters.values()) for (const w of list) w.reject(new Error('closed'));
    s.waiters.clear();
    s.files.clear();
  }
  sessions.delete(session);
}

async function thumb(bytes: ArrayBuffer, mime: string, maxWidth: number): Promise<ThumbResult> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
    throw new Error('no-offscreen');
  }
  const blob = new Blob([bytes], { type: mime });
  const full = await createImageBitmap(blob);
  const srcW = full.width;
  const srcH = full.height;
  // A wraparound cover holds the back on the left and the front on the right.
  const wrap = srcW > srcH * 1.15;
  const sx = wrap ? Math.floor(srcW / 2) : 0;
  const sw = wrap ? srcW - sx : srcW;
  const scale = Math.min(1, maxWidth / sw);
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  const canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext('2d');
  if (!g) throw new Error('no-offscreen');
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  if (scale < 0.5 && !wrap) {
    // Halve in steps for a cleaner downscale than one big jump.
    let cur: ImageBitmap | OffscreenCanvas = full;
    let cw = srcW;
    let ch = srcH;
    while (cw / 2 > w) {
      const next = new OffscreenCanvas(Math.round(cw / 2), Math.round(ch / 2));
      const ng = next.getContext('2d')!;
      ng.imageSmoothingQuality = 'high';
      ng.drawImage(cur, 0, 0, next.width, next.height);
      cur = next;
      cw = next.width;
      ch = next.height;
    }
    g.drawImage(cur, 0, 0, w, h);
  } else {
    g.drawImage(full, sx, 0, sw, srcH, 0, 0, w, h);
  }
  full.close();
  const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
  return { blob: out, width: w, height: h };
}

ctx.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'open':
        post({ type: 'result', id: msg.id, value: await open(msg.session, msg.data) });
        break;
      case 'page':
        post({ type: 'result', id: msg.id, value: await page(msg.session, msg.index) });
        break;
      case 'close':
        close(msg.session);
        post({ type: 'result', id: msg.id, value: true });
        break;
      case 'rarFirst': {
        const file = await extractFirstFromRar(msg.data, msg.want === 'comicinfo' ? (n) => /(^|\/)comicinfo\.xml$/i.test(n) : isImageName);
        post({ type: 'result', id: msg.id, value: file ? { name: file.name, bytes: file.bytes } : null });
        break;
      }
      case 'thumb':
        post({ type: 'result', id: msg.id, value: await thumb(msg.bytes, msg.mime, msg.maxWidth) });
        break;
    }
  } catch (err) {
    post({ type: 'error', id: msg.id, error: errorPayload(err) });
  }
};
