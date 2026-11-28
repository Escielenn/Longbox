/**
 * Minimal ZIP reader built for comics: reads the central directory from the
 * end of the file and pulls single entries, so it works both on archives in
 * memory and on remote files read with HTTP ranges (a cover costs two small
 * requests instead of a full download).
 */
import { Inflate, inflateSync } from 'fflate';
import { ArchiveError } from './errors';
import type { ByteSource } from './bytes';

export interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  size: number;
  localOffset: number;
  extraLength: number;
  isDir: boolean;
}

export { ArchiveError };

const EOCD_SIG = 0x06054b50;
const EOCD64_LOCATOR_SIG = 0x07064b50;
const EOCD64_SIG = 0x06064b50;
const CDH_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

const utf8 = new TextDecoder('utf-8', { fatal: true });
const latin1 = new TextDecoder('latin1');

function u16(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}
function u32(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}
function u64(b: Uint8Array, o: number): number {
  return u32(b, o) + u32(b, o + 4) * 0x100000000;
}

function decodeName(bytes: Uint8Array, utf8Flag: boolean): string {
  if (utf8Flag) return new TextDecoder('utf-8').decode(bytes);
  try {
    return utf8.decode(bytes);
  } catch {
    return latin1.decode(bytes);
  }
}

export async function readZipDirectory(src: ByteSource): Promise<ZipEntry[]> {
  if (src.size < 22) throw new ArchiveError('corrupt', 'The ZIP file is too small to be valid.');
  const tailLen = Math.min(src.size, 22 + 0xffff + 20);
  const tailStart = src.size - tailLen;
  const tail = await src.read(tailStart, tailLen);

  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (u32(tail, i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ArchiveError('corrupt', 'Could not find the ZIP directory. The file may be damaged or incomplete.');

  let count = u16(tail, eocd + 10);
  let cdSize = u32(tail, eocd + 12);
  let cdOffset = u32(tail, eocd + 16);

  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const loc = eocd - 20;
    if (loc >= 0 && u32(tail, loc) === EOCD64_LOCATOR_SIG) {
      const eocd64Offset = u64(tail, loc + 8);
      const rec = await src.read(eocd64Offset, 56);
      if (u32(rec, 0) === EOCD64_SIG) {
        count = u64(rec, 32);
        cdSize = u64(rec, 40);
        cdOffset = u64(rec, 48);
      }
    }
  }

  // Some tools prepend data (self-extractors); shift if the directory isn't where it claims.
  const eocdAbs = tailStart + eocd;
  if (cdOffset + cdSize > eocdAbs) cdOffset = Math.max(0, eocdAbs - cdSize);

  const cd = cdOffset >= tailStart ? tail.subarray(cdOffset - tailStart, cdOffset - tailStart + cdSize) : await src.read(cdOffset, cdSize);
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count && p + 46 <= cd.byteLength; i++) {
    if (u32(cd, p) !== CDH_SIG) break;
    const flags = u16(cd, p + 8);
    const method = u16(cd, p + 10);
    let compressedSize = u32(cd, p + 20);
    let size = u32(cd, p + 24);
    const nameLen = u16(cd, p + 28);
    const extraLen = u16(cd, p + 30);
    const commentLen = u16(cd, p + 32);
    let localOffset = u32(cd, p + 42);
    let name = decodeName(cd.subarray(p + 46, p + 46 + nameLen), (flags & 0x800) !== 0);

    const extra = cd.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
    let e = 0;
    while (e + 4 <= extra.byteLength) {
      const id = u16(extra, e);
      const len = u16(extra, e + 2);
      const body = extra.subarray(e + 4, e + 4 + len);
      if (id === 0x0001) {
        let q = 0;
        if (size === 0xffffffff && q + 8 <= body.byteLength) { size = u64(body, q); q += 8; }
        if (compressedSize === 0xffffffff && q + 8 <= body.byteLength) { compressedSize = u64(body, q); q += 8; }
        if (localOffset === 0xffffffff && q + 8 <= body.byteLength) { localOffset = u64(body, q); q += 8; }
      } else if (id === 0x7075 && body.byteLength > 5) {
        name = new TextDecoder('utf-8').decode(body.subarray(5));
      }
      e += 4 + len;
    }

    entries.push({
      name: name.replace(/\\/g, '/'),
      method,
      flags,
      compressedSize,
      size,
      localOffset,
      extraLength: extraLen,
      isDir: name.endsWith('/') || name.endsWith('\\'),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** No page (or anything else in a comic) unpacks to more than this; a crafted file can claim, or expand to, far more. */
export const MAX_ENTRY_BYTES = 256 * 1024 * 1024;

const tooBig = (name: string) => new ArchiveError('corrupt', `“${name}” is too big to unpack (over ${MAX_ENTRY_BYTES / 1024 / 1024} MB), so the archive may be damaged.`);

/** Inflate without trusting any size the archive gives: stops once the output passes `cap`. */
export function inflateCapped(data: Uint8Array, cap: number, name: string): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const inflater = new Inflate((chunk) => {
    total += chunk.byteLength;
    if (total > cap) throw tooBig(name);
    chunks.push(chunk);
  });
  inflater.push(data, true);
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

export function decompressZipData(entry: Pick<ZipEntry, 'method' | 'size' | 'name' | 'flags'>, data: Uint8Array): Uint8Array {
  if (entry.flags & 0x1) throw new ArchiveError('encrypted', 'This comic is password-protected, which Longbox can’t open.');
  if (entry.method === 0) return data;
  if (entry.method === 8) {
    if (entry.size > MAX_ENTRY_BYTES) throw tooBig(entry.name);
    if (entry.size > 0) {
      try {
        return inflateSync(data, { out: new Uint8Array(entry.size) });
      } catch {
        /* the size it gave was wrong: unpack it again, counting */
      }
    }
    return inflateCapped(data, MAX_ENTRY_BYTES, entry.name);
  }
  const names: Record<number, string> = { 9: 'Deflate64', 12: 'bzip2', 14: 'LZMA', 93: 'Zstandard', 95: 'XZ', 98: 'PPMd' };
  throw new ArchiveError(
    'unsupported-compression',
    `“${entry.name}” uses ${names[entry.method] ?? `compression method ${entry.method}`}, which browsers can’t unpack. Re-saving the CBZ with standard ZIP compression fixes it.`,
  );
}

/** Read and decompress one entry. Fetches the local header and data in a single read when it can. */
export async function readZipEntry(src: ByteSource, entry: ZipEntry): Promise<Uint8Array> {
  const guessHeader = 30 + new TextEncoder().encode(entry.name).byteLength + entry.extraLength + 64;
  const chunk = await src.read(entry.localOffset, guessHeader + entry.compressedSize);
  if (chunk.byteLength < 30 || u32(chunk, 0) !== LFH_SIG) throw new ArchiveError('corrupt', `“${entry.name}” is damaged inside the archive.`);
  const dataStart = 30 + u16(chunk, 26) + u16(chunk, 28);
  let data: Uint8Array;
  if (dataStart + entry.compressedSize <= chunk.byteLength) {
    data = chunk.subarray(dataStart, dataStart + entry.compressedSize);
  } else {
    data = await src.read(entry.localOffset + dataStart, entry.compressedSize);
  }
  return decompressZipData(entry, data);
}
