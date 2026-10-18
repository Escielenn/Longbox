/**
 * RAR (CBR) support.
 *
 * Decompression uses RARLAB's own unrar code compiled to WebAssembly
 * (node-unrar-js), which handles RAR4, RAR5 and solid archives. A small header
 * walker lets Longbox find where the first page ends, so a cover can be pulled
 * from the first megabyte or two of a comic instead of the whole file.
 */
import { createExtractorFromData } from 'node-unrar-js/esm/index.esm.js';
import { ArchiveError } from './zip';

export interface RarEntry {
  name: string;
  isDir: boolean;
  headerOffset: number;
  dataOffset: number;
  packSize: number;
  unpSize: number;
}

export interface RarWalk {
  format: 'rar4' | 'rar5';
  entries: RarEntry[];
  /** Offset where parsing stopped because the buffer ran out (or the archive ended). */
  stoppedAt: number;
  complete: boolean;
  encryptedHeaders: boolean;
  solid: boolean;
}

const utf8 = new TextDecoder('utf-8');
const utf8Strict = new TextDecoder('utf-8', { fatal: true });
const latin1 = new TextDecoder('latin1');

function u16(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}
function u32(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

/** RAR5 variable-length integer. Returns [value, bytesUsed]; bytesUsed is 0 if the buffer ran out. */
function vint(b: Uint8Array, o: number): [number, number] {
  let value = 0;
  let mul = 1;
  for (let i = 0; i < 10; i++) {
    if (o + i >= b.byteLength) return [0, 0];
    const byte = b[o + i];
    value += (byte & 0x7f) * mul;
    mul *= 128;
    if ((byte & 0x80) === 0) return [value, i + 1];
  }
  return [value, 10];
}

/** RAR 3.x/4.x stored non-ASCII names in a compact custom encoding after a NUL byte. */
export function decodeRar4Name(field: Uint8Array, unicodeFlag: boolean): string {
  const zero = field.indexOf(0);
  if (!unicodeFlag) {
    // No Unicode flag: OEM code page, though many Unix tools simply wrote UTF-8.
    try {
      return utf8Strict.decode(field);
    } catch {
      return latin1.decode(field);
    }
  }
  if (zero < 0) return utf8.decode(field);
  const name = field.subarray(0, zero);
  const enc = field.subarray(zero + 1);
  const out: number[] = [];
  let encPos = 0;
  let decPos = 0;
  const highByte = enc.byteLength > 0 ? enc[encPos++] : 0;
  let flags = 0;
  let flagBits = 0;
  while (encPos < enc.byteLength) {
    if (flagBits === 0) {
      flags = enc[encPos++];
      flagBits = 8;
    }
    switch (flags >> 6) {
      case 0:
        if (encPos >= enc.byteLength) break;
        out[decPos++] = enc[encPos++];
        break;
      case 1:
        if (encPos >= enc.byteLength) break;
        out[decPos++] = enc[encPos++] + (highByte << 8);
        break;
      case 2:
        if (encPos + 1 >= enc.byteLength) { encPos = enc.byteLength; break; }
        out[decPos++] = enc[encPos] + (enc[encPos + 1] << 8);
        encPos += 2;
        break;
      case 3: {
        if (encPos >= enc.byteLength) break;
        let length = enc[encPos++];
        if (length & 0x80) {
          if (encPos >= enc.byteLength) break;
          const correction = enc[encPos++];
          for (length = (length & 0x7f) + 2; length > 0 && decPos < name.byteLength; length--, decPos++) {
            out[decPos] = ((name[decPos] + correction) & 0xff) + (highByte << 8);
          }
        } else {
          for (length += 2; length > 0 && decPos < name.byteLength; length--, decPos++) out[decPos] = name[decPos];
        }
        break;
      }
    }
    flags = (flags << 2) & 0xff;
    flagBits -= 2;
  }
  return String.fromCharCode(...out);
}

let crcTable: Uint32Array | null = null;
function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.byteLength; i++) crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * RAR5 archives usually carry a "locator" pointing at quick-open data at the
 * very end of the file, and unrar jumps there on open. When Longbox only has
 * the start of the file, clear the locator (and fix the header checksum) so
 * unrar reads the archive front to back instead.
 */
export function stripRar5Locator(buf: Uint8Array): boolean {
  if (rarFormatOf(buf) !== 'rar5') return false;
  const [headerSize, hsLen] = vint(buf, 12);
  if (!hsLen) return false;
  const headerStart = 12 + hsLen;
  const headerEnd = headerStart + headerSize;
  if (headerEnd > buf.byteLength) return false;
  let q = headerStart;
  const [type, l1] = vint(buf, q);
  q += l1;
  if (type !== 1) return false;
  const [hflags, l2] = vint(buf, q);
  q += l2;
  if (!(hflags & 0x1)) return false;
  const [extraSize] = vint(buf, q);
  let changed = false;
  let r = headerEnd - extraSize;
  while (r < headerEnd) {
    const [size, s1] = vint(buf, r);
    if (!s1 || size === 0) break;
    const recStart = r + s1;
    const [recType, s2] = vint(buf, recStart);
    const flagsAt = recStart + s2;
    if (recType === 1 && buf[flagsAt] !== 0 && (buf[flagsAt] & 0x80) === 0) {
      buf[flagsAt] = 0;
      changed = true;
    }
    r = recStart + size;
  }
  if (changed) {
    const crc = crc32(buf.subarray(12, headerEnd));
    buf[8] = crc & 0xff;
    buf[9] = (crc >>> 8) & 0xff;
    buf[10] = (crc >>> 16) & 0xff;
    buf[11] = (crc >>> 24) & 0xff;
  }
  return changed;
}

export function rarFormatOf(buf: Uint8Array): 'rar4' | 'rar5' {
  return buf.byteLength >= 8 && buf[6] === 0x01 && buf[7] === 0x00 ? 'rar5' : 'rar4';
}

/** Walk headers in a buffer that holds the start of the archive. */
export function walkRarHeaders(buf: Uint8Array): RarWalk {
  const format = rarFormatOf(buf);
  return walkRarBlocks(buf, format, 0, format === 'rar5' ? 8 : 7);
}

/**
 * Walk headers in `buf`, whose first byte sits at absolute offset `bufStart`,
 * beginning at absolute offset `from`. Offsets in the result are absolute, so
 * a caller can keep walking a remote file chunk by chunk, skipping file data.
 */
export function walkRarBlocks(buf: Uint8Array, format: 'rar4' | 'rar5', bufStart: number, from: number): RarWalk {
  return format === 'rar5' ? walkRar5(buf, bufStart, from) : walkRar4(buf, bufStart, from);
}

function walkRar4(buf: Uint8Array, base: number, from: number): RarWalk {
  const walk: RarWalk = { format: 'rar4', entries: [], stoppedAt: from, complete: false, encryptedHeaders: false, solid: false };
  let p = from - base;
  while (p >= 0 && p + 7 <= buf.byteLength) {
    const type = buf[p + 2];
    const flags = u16(buf, p + 3);
    const headSize = u16(buf, p + 5);
    if (headSize < 7) break;
    if (p + headSize > buf.byteLength) break;
    let addSize = 0;
    if (type === 0x73) {
      if (flags & 0x0080) {
        walk.encryptedHeaders = true;
        break;
      }
      if (flags & 0x0008) walk.solid = true;
    } else if (type === 0x74) {
      let pack = u32(buf, p + 7);
      let unp = u32(buf, p + 11);
      const nameSize = u16(buf, p + 26);
      let nameOff = p + 32;
      if (flags & 0x100) {
        pack += u32(buf, p + 32) * 0x100000000;
        unp += u32(buf, p + 36) * 0x100000000;
        nameOff = p + 40;
      }
      const name = decodeRar4Name(buf.subarray(nameOff, Math.min(nameOff + nameSize, p + headSize)), (flags & 0x200) !== 0);
      walk.entries.push({
        name: name.replace(/\\/g, '/'),
        isDir: (flags & 0xe0) === 0xe0,
        headerOffset: base + p,
        dataOffset: base + p + headSize,
        packSize: pack,
        unpSize: unp,
      });
      addSize = pack;
    } else if (type === 0x7b) {
      walk.complete = true;
      p += headSize;
      break;
    } else if (flags & 0x8000) {
      addSize = u32(buf, p + 7);
    }
    p += headSize + addSize;
  }
  walk.stoppedAt = base + p;
  return walk;
}

function walkRar5(buf: Uint8Array, base: number, from: number): RarWalk {
  const walk: RarWalk = { format: 'rar5', entries: [], stoppedAt: from, complete: false, encryptedHeaders: false, solid: false };
  let p = from - base;
  while (p >= 0 && p + 6 <= buf.byteLength) {
    const [headerSize, hsLen] = vint(buf, p + 4);
    if (!hsLen || headerSize === 0) break;
    const headerStart = p + 4 + hsLen;
    if (headerStart + headerSize > buf.byteLength) break;
    let q = headerStart;
    const [type, l1] = vint(buf, q);
    q += l1;
    const [hflags, l2] = vint(buf, q);
    q += l2;
    let dataSize = 0;
    if (hflags & 0x1) {
      const [, l] = vint(buf, q);
      q += l;
    }
    if (hflags & 0x2) {
      const [d, l] = vint(buf, q);
      dataSize = d;
      q += l;
    }
    if (type === 1) {
      const [arcFlags] = vint(buf, q);
      if (arcFlags & 0x4) walk.solid = true;
    } else if (type === 4) {
      walk.encryptedHeaders = true;
      break;
    } else if (type === 5) {
      walk.complete = true;
      p = headerStart + headerSize;
      break;
    } else if (type === 2) {
      const [fileFlags, a] = vint(buf, q);
      q += a;
      const [unpSize, b] = vint(buf, q);
      q += b;
      const [, c] = vint(buf, q);
      q += c;
      if (fileFlags & 0x2) q += 4;
      if (fileFlags & 0x4) q += 4;
      const [, d] = vint(buf, q);
      q += d;
      const [, e] = vint(buf, q);
      q += e;
      const [nameLen, f] = vint(buf, q);
      q += f;
      const name = utf8.decode(buf.subarray(q, Math.min(q + nameLen, headerStart + headerSize)));
      walk.entries.push({
        name,
        isDir: (fileFlags & 0x1) !== 0,
        headerOffset: base + p,
        dataOffset: base + headerStart + headerSize,
        packSize: dataSize,
        unpSize,
      });
    }
    p = headerStart + headerSize + dataSize;
  }
  walk.stoppedAt = base + p;
  return walk;
}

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
