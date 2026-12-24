/**
 * PDF comics, through Mozilla's PDF.js, loaded the first time a PDF opens or
 * needs a cover. PDF.js reads the file in a worker of its own; its pages are
 * drawn here, on the page (where PDF.js can draw), and handed on as images,
 * like any other comic's pages. The legacy build carries its own fallbacks
 * for older Safari.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { BlobSource, type ByteSource } from './bytes';
import { ArchiveError } from './errors';

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');

let lib: Promise<PdfJs> | null = null;

function pdfjs(): Promise<PdfJs> {
  lib ??= Promise.all([import('pdfjs-dist/legacy/build/pdf.min.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]).then(([m, worker]) => {
    const pdf = m as unknown as PdfJs;
    pdf.GlobalWorkerOptions.workerSrc = worker.default;
    return pdf;
  });
  lib.catch(() => (lib = null));
  return lib;
}

const WASM_URL = typeof __PDFJS_WASM__ === 'string' ? __PDFJS_WASM__ : undefined;

function options() {
  return {
    wasmUrl: WASM_URL,
    // Comics need no forms, scripts or annotations, and a damaged page shouldn't stop the rest.
    enableXfa: false,
    stopAtErrors: false,
    useSystemFonts: true,
  };
}

function pdfError(err: unknown): Error {
  const name = (err as { name?: string })?.name;
  if (name === 'PasswordException') return new ArchiveError('encrypted', 'This PDF is password-protected, which Longbox can’t open.');
  if (name === 'InvalidPDFException') return new ArchiveError('corrupt', 'This PDF couldn’t be read. It may be damaged or still uploading.');
  return err instanceof Error ? err : new Error(String(err));
}

/** An open PDF, and how to let it go (stopping its reading and freeing PDF.js's memory). */
export interface OpenPdf {
  doc: PDFDocumentProxy;
  close(): void;
}

async function open(task: { promise: Promise<PDFDocumentProxy>; destroy(): Promise<void> }): Promise<OpenPdf> {
  try {
    const doc = await task.promise;
    return { doc, close: () => void task.destroy().catch(() => undefined) };
  } catch (err) {
    void task.destroy().catch(() => undefined);
    throw pdfError(err);
  }
}

/** Open a PDF held in memory. */
export async function openPdf(data: ArrayBuffer | Uint8Array): Promise<OpenPdf> {
  const pdf = await pdfjs();
  return open(pdf.getDocument({ ...options(), data: data instanceof Uint8Array ? data : new Uint8Array(data) }));
}

/**
 * Open a PDF in Dropbox (or a very big one on this device), reading only the
 * ranges PDF.js asks for: enough for its first page's cover without
 * downloading the whole file.
 */
export async function openPdfRanges(src: ByteSource): Promise<OpenPdf> {
  const pdf = await pdfjs();
  const first = await src.read(0, Math.min(src.size, 64 * 1024));
  class Ranges extends pdf.PDFDataRangeTransport {
    override requestDataRange(begin: number, end: number): void {
      void src.read(begin, end - begin, true).then(
        (chunk) => this.onDataRange(begin, chunk),
        () => undefined, // PDF.js gives up on the document, which the caller hears about
      );
    }
  }
  return open(pdf.getDocument({ ...options(), range: new Ranges(src.size, first), disableAutoFetch: true, disableStream: true, rangeChunkSize: 128 * 1024 }));
}

export interface DrawnPage {
  blob: Blob;
  mime: string;
  width: number;
  height: number;
}

/** Draw one page (from 0) about `width` pixels wide, as a JPEG. */
export async function drawPdfPage(doc: PDFDocumentProxy, index: number, width: number): Promise<DrawnPage> {
  const page = await doc.getPage(index + 1);
  try {
    const natural = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.max(0.1, Math.min(4, width / natural.width)) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const canvasContext = canvas.getContext('2d', { alpha: false });
    if (!canvasContext) throw new Error('This browser couldn’t draw the page.');
    await page.render({ canvas, canvasContext, viewport, background: '#ffffff' }).promise;
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('This browser couldn’t draw the page.'))), 'image/jpeg', 0.88));
    const out = { blob, mime: 'image/jpeg', width: canvas.width, height: canvas.height };
    // Let the canvas go now: a long PDF draws many.
    canvas.width = 0;
    canvas.height = 0;
    return out;
  } finally {
    page.cleanup();
  }
}

/** How wide to draw a page for reading: sharp on this screen, without drawing more than it shows. */
export function readingWidth(): number {
  const dpr = Math.min(3, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const screenWidth = typeof window !== 'undefined' ? Math.max(window.screen?.width ?? 0, window.innerWidth || 0) : 1200;
  return Math.round(Math.min(2800, Math.max(1000, screenWidth * dpr)));
}

/** A PDF opened for reading, with the same shape as a comic opened in the reader's worker. */
export interface PdfReading {
  pages: string[];
  page(index: number): Promise<DrawnPage & { name: string }>;
  close(): void;
}

export async function readPdf(data: ArrayBuffer | Blob): Promise<PdfReading> {
  const { doc, close } = data instanceof Blob ? await openPdfRanges(new BlobSource(data)) : await openPdf(data);
  const pages = Array.from({ length: doc.numPages }, (_, i) => `page ${String(i + 1).padStart(4, '0')}`);
  if (!pages.length) {
    close();
    throw new ArchiveError('empty', 'This PDF has no pages.');
  }
  // One page drawn at a time: two at once would only slow both.
  let queue: Promise<unknown> = Promise.resolve();
  return {
    pages,
    page(index) {
      const job = queue.then(async () => ({ ...(await drawPdfPage(doc, index, readingWidth())), name: pages[index] }));
      queue = job.catch(() => undefined);
      return job;
    },
    close,
  };
}
