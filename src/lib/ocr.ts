/**
 * Reading the words in a box drawn around a balloon (key Q), so its
 * quotation fills itself in. It runs on this device: the page never leaves
 * it. The reader (Tesseract) and its English data come from Longbox itself,
 * fetched the first time it's used (about 7 MB) and kept for offline use.
 */
import type { Worker } from 'tesseract.js';
import { cleanOcrText } from './ocrText';

/** Where the build puts the reader's files (build/ocrAssets.ts). */
const OCR_DIR = __OCR_DIR__;

/** Let the reader go after this long unused, to give back its memory. */
const IDLE_MS = 90_000;

let worker: Promise<Worker> | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;

function getWorker(): Promise<Worker> {
  if (!worker) {
    worker = (async () => {
      const { createWorker, OEM, PSM } = await import('tesseract.js');
      const w = await createWorker('eng', OEM.LSTM_ONLY, {
        workerPath: `${OCR_DIR}worker.min.js`,
        corePath: OCR_DIR,
        langPath: OCR_DIR,
        // Same-origin files, loaded as they are: the app's security policy allows nothing else.
        workerBlobURL: false,
      });
      // A balloon is one block of text.
      await w.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
      return w;
    })();
    worker.catch(() => {
      worker = null;
    });
  }
  return worker;
}

function release() {
  clearTimeout(idle);
  idle = setTimeout(() => {
    const w = worker;
    worker = null;
    void w?.then((x) => x.terminate()).catch(() => undefined);
  }, IDLE_MS);
}

/**
 * The image made ready to read: grey, and lettering this small doubled in
 * size, which reads noticeably better.
 */
async function prepare(image: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(image);
  const scale = Math.max(bitmap.width, bitmap.height) < 1000 ? 2 : 1;
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width * scale;
  canvas.height = bitmap.height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas');
  ctx.imageSmoothingQuality = 'high';
  ctx.filter = 'grayscale(1)';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

/** Whether the reader has been fetched in this session (so it'll start quickly). */
export function ocrReady(): boolean {
  return worker != null;
}

/** The words in this image of a balloon or caption, tidied into one quotation. Empty when none could be read. */
export async function readBalloon(image: Blob): Promise<string> {
  clearTimeout(idle);
  try {
    const [w, canvas] = await Promise.all([getWorker(), prepare(image)]);
    const { data } = await w.recognize(canvas);
    return cleanOcrText(data.text);
  } finally {
    release();
  }
}
