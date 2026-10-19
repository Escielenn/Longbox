/**
 * RAR (CBR) support.
 *
 * Decompression uses RARLAB's own unrar code compiled to WebAssembly
 * (node-unrar-js), which handles RAR4, RAR5 and solid archives. The header
 * walker that finds where the first page ends lives in rarHeaders.ts.
 */
import { createExtractorFromData } from 'node-unrar-js/esm/index.esm.js';
import { ArchiveError } from './errors';

export * from './rarHeaders';

// ---------------------------------------------------------------------------
// Decompression through unrar (WebAssembly)
// ---------------------------------------------------------------------------

let wasmBinary: ArrayBuffer | null = null;
let wasmLoader: (() => Promise<ArrayBuffer>) | null = null;

/** Tell the RAR code how to load unrar.wasm (a fetch in the browser, a file read in tests). */
export function setUnrarWasmLoader(loader: () => Promise<ArrayBuffer>): void {
  wasmLoader = loader;
}

async function getWasm(): Promise<ArrayBuffer> {
  if (wasmBinary) return wasmBinary;
  if (!wasmLoader) throw new Error('unrar.wasm loader not configured');
  wasmBinary = await wasmLoader();
  return wasmBinary;
}

/** unrar keeps global state, so only one archive can be worked on at a time per thread. */
class Mutex {
  private tail: Promise<void> = Promise.resolve();
  lock(): Promise<() => void> {
    let release!: () => void;
    const next = new Promise<void>((r) => (release = r));
    const prev = this.tail;
    this.tail = prev.then(() => next);
    return prev.then(() => release);
  }
}
const rarLock = new Mutex();

type AnyExtractor = Awaited<ReturnType<typeof createExtractorFromData>>;

function releaseExtractor(ex: AnyExtractor) {
  const internal = ex as unknown as { _archive: unknown; closeArc?: () => void; unrar?: { extractor: unknown } };
  try {
    if (internal._archive && internal.closeArc) internal.closeArc();
  } catch {
    /* already closed */
  }
  if (internal.unrar && internal.unrar.extractor === ex) internal.unrar.extractor = null;
}

function toArchiveError(err: unknown): Error {
  const reason = (err as { reason?: string })?.reason;
  if (reason === 'ERAR_MISSING_PASSWORD' || reason === 'ERAR_BAD_PASSWORD') {
    return new ArchiveError('encrypted', 'This comic is password-protected, which Longbox can’t open.');
  }
  if (reason === 'ERAR_BAD_ARCHIVE' || reason === 'ERAR_UNKNOWN_FORMAT') {
    return new ArchiveError('not-archive', 'This file isn’t a RAR archive Longbox can read.');
  }
  if (reason === 'ERAR_BAD_DATA' || reason === 'ERAR_EREAD') {
    return new ArchiveError('corrupt', 'The archive is damaged or incomplete.');
  }
  return err instanceof Error ? err : new Error(String(err));
}

export interface RarListing {
  names: string[];
  solid: boolean;
}

export async function listRar(data: ArrayBuffer): Promise<RarListing> {
  const release = await rarLock.lock();
  let ex: AnyExtractor | null = null;
  try {
    ex = await createExtractorFromData({ wasmBinary: await getWasm(), data });
    const { arcHeader, fileHeaders } = ex.getFileList();
    const names: string[] = [];
    for (const fh of fileHeaders) {
      if (fh.flags.encrypted) throw new ArchiveError('encrypted', 'This comic is password-protected, which Longbox can’t open.');
      if (!fh.flags.directory) names.push(fh.name.replace(/\\/g, '/'));
    }
    return { names, solid: arcHeader.flags.solid };
  } catch (err) {
    throw toArchiveError(err);
  } finally {
    if (ex) releaseExtractor(ex);
    release();
  }
}

export interface ExtractedFile {
  name: string;
  bytes: Uint8Array;
}

/**
 * Extract matching files in archive order, yielding each as soon as it is
 * ready. `shouldStop` lets a closed reader abandon a long extraction.
 */
export async function extractRar(
  data: ArrayBuffer,
  wanted: (name: string) => boolean,
  onFile: (file: ExtractedFile) => void,
  shouldStop: () => boolean = () => false,
  yieldEvery = 1,
): Promise<void> {
  const release = await rarLock.lock();
  let ex: AnyExtractor | null = null;
  try {
    ex = await createExtractorFromData({ wasmBinary: await getWasm(), data });
    const { files } = ex.extract({ files: (fh) => !fh.flags.directory && wanted(fh.name.replace(/\\/g, '/')) });
    let n = 0;
    while (true) {
      if (shouldStop()) break;
      const step = files.next();
      if (step.done) break;
      const f = step.value;
      if (f.extraction) onFile({ name: f.fileHeader.name.replace(/\\/g, '/'), bytes: f.extraction });
      if (++n % yieldEvery === 0) await new Promise((r) => setTimeout(r, 0));
    }
  } catch (err) {
    throw toArchiveError(err);
  } finally {
    if (ex) releaseExtractor(ex);
    release();
  }
}

/**
 * Pull the first matching file out of the start of a RAR, even when the
 * buffer stops right after it (as with a ranged download for a cover).
 */
export async function extractFirstFromRar(data: ArrayBuffer, wanted: (name: string) => boolean): Promise<ExtractedFile | null> {
  const release = await rarLock.lock();
  let ex: AnyExtractor | null = null;
  try {
    ex = await createExtractorFromData({ wasmBinary: await getWasm(), data });
    const { files } = ex.extract({ files: (fh) => !fh.flags.directory && wanted(fh.name.replace(/\\/g, '/')) });
    const step = files.next();
    if (step.done || !step.value.extraction) return null;
    return { name: step.value.fileHeader.name.replace(/\\/g, '/'), bytes: step.value.extraction };
  } catch (err) {
    throw toArchiveError(err);
  } finally {
    if (ex) releaseExtractor(ex);
    release();
  }
}
