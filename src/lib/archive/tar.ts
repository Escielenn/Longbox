/**
 * CBT: comics in a tar archive. A tar keeps its files one after another,
 * uncompressed, each behind a 512-byte header, so a page is just a slice of
 * the file. POSIX (ustar), GNU long names and pax headers are understood.
 */
import type { ByteSource } from './bytes';
import { ArchiveError } from './errors';

const BLOCK = 512;

export interface TarEntry {
  name: string;
  /** Where its bytes start in the archive. */
  offset: number;
  size: number;
  isDir: boolean;
}

const utf8 = new TextDecoder('utf-8');

function text(b: Uint8Array, at: number, len: number): string {
  let end = at;
  while (end < at + len && b[end] !== 0) end++;
  return utf8.decode(b.subarray(at, end));
}

/** A numeric field: octal digits, or (GNU, for big files) base-256 with the top bit set. */
function number(b: Uint8Array, at: number, len: number): number {
  if (b[at] & 0x80) {
    let n = 0;
    for (let i = 1; i < len; i++) n = n * 256 + b[at + i];
    return n;
  }
  const s = text(b, at, len).trim();
  // Octal digits only: no sign, so a crafted header can't claim a negative size and loop back on itself.
  if (!s) return 0;
  if (!/^[0-7]+$/.test(s)) throw new ArchiveError('corrupt', 'This CBT’s tar headers are damaged.');
  return parseInt(s, 8);
}

function allZero(b: Uint8Array): boolean {
  for (let i = 0; i < b.length; i++) if (b[i] !== 0) return false;
  return true;
}

/** Whether a header's checksum holds (the checksum field counts as spaces). */
function checksumOk(h: Uint8Array): boolean {
  const want = number(h, 148, 8);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i];
  return sum === want;
}

/** "path=" from a pax extended header's records ("len key=value\n"). */
function paxPath(data: Uint8Array): string | null {
  const s = utf8.decode(data);
  let i = 0;
  while (i < s.length) {
    const space = s.indexOf(' ', i);
    if (space < 0) break;
    const len = parseInt(s.slice(i, space), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const record = s.slice(space + 1, i + len - 1);
    if (record.startsWith('path=')) return record.slice(5);
    i += len;
  }
  return null;
}

interface Header {
  name: string;
  type: string;
  size: number;
}

function header(h: Uint8Array): Header {
  if (!checksumOk(h)) throw new ArchiveError('corrupt', 'This CBT’s tar headers are damaged.');
  let name = text(h, 0, 100);
  const ustar = text(h, 257, 5) === 'ustar';
  const prefix = ustar ? text(h, 345, 155) : '';
  if (prefix) name = `${prefix}/${name}`;
  return { name, type: String.fromCharCode(h[156] || 0x30), size: number(h, 124, 12) };
}

/**
 * Walk the archive's headers. `read` gives bytes at an offset; walking stops
 * at the end marker, at the end of the file, or when `enough` says so.
 */
async function walk(
  size: number,
  read: (at: number, len: number, exact?: boolean) => Promise<Uint8Array>,
  enough: (entries: TarEntry[]) => boolean = () => false,
): Promise<{ entries: TarEntry[]; complete: boolean }> {
  const entries: TarEntry[] = [];
  let pos = 0;
  let longName: string | null = null;
  while (pos + BLOCK <= size) {
    // Past the first header, read just the header: the file between headers isn't needed yet.
    const h = await read(pos, BLOCK, pos > 0);
    if (allZero(h)) return { entries, complete: true };
    const { name, type, size: len } = header(h);
    if (!Number.isSafeInteger(len) || len < 0 || len > size) throw new ArchiveError('corrupt', 'This CBT’s tar headers are damaged.');
    const dataAt = pos + BLOCK;
    const next = dataAt + Math.ceil(len / BLOCK) * BLOCK;
    // Always forward: a header that doesn't move on would be read again forever.
    if (next <= pos) throw new ArchiveError('corrupt', 'This CBT’s tar headers are damaged.');
    if (type === 'L') longName = text(await read(dataAt, len, true), 0, len);
    else if (type === 'x') longName = paxPath(await read(dataAt, len, true)) ?? longName;
    else if (type !== 'g') {
      const full = (longName ?? name).replace(/\\/g, '/').replace(/^\.\//, '');
      longName = null;
      if (type === '0' || type === '5' || type === '7') entries.push({ name: type === '5' ? full.replace(/\/$/, '') : full, offset: dataAt, size: len, isDir: type === '5' || full.endsWith('/') });
      if (enough(entries)) return { entries, complete: false };
    }
    pos = next;
  }
  return { entries, complete: true };
}

/** Every entry of a tar held in memory. */
export async function listTar(bytes: Uint8Array): Promise<TarEntry[]> {
  const { entries } = await walk(bytes.byteLength, async (at, len) => bytes.subarray(at, at + len));
  return entries;
}

/** One entry's bytes from a tar held in memory. */
export function tarEntryBytes(bytes: Uint8Array, entry: TarEntry): Uint8Array {
  return bytes.subarray(entry.offset, entry.offset + entry.size);
}

/** The first entries of a tar read through ranges, stopping when `enough` says so. */
export function walkTar(src: ByteSource, enough: (entries: TarEntry[]) => boolean): Promise<{ entries: TarEntry[]; complete: boolean }> {
  return walk(src.size, (at, len, exact) => src.read(at, len, exact), enough);
}
