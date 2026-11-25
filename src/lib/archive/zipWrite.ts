/**
 * Put a new ComicInfo.xml into a CBZ without touching its pages: every other
 * entry is copied byte for byte (compressed data, checksums and all), any
 * ComicInfo.xml already there is left out, and the new one goes at the end
 * with a fresh central directory. Nothing is unpacked or packed again, so a
 * 100 MB comic is rewritten in a moment and its images come out identical.
 */
import { deflateSync } from 'fflate';
import { isComicInfoName } from '../comicInfo';
import { ArchiveError } from './errors';

const EOCD_SIG = 0x06054b50;
const CDH_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

function u16(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}
function u32(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}
function put16(b: Uint8Array, o: number, v: number) {
  b[o] = v & 0xff;
  b[o + 1] = (v >>> 8) & 0xff;
}
function put32(b: Uint8Array, o: number, v: number) {
  b[o] = v & 0xff;
  b[o + 1] = (v >>> 8) & 0xff;
  b[o + 2] = (v >>> 16) & 0xff;
  b[o + 3] = (v >>> 24) & 0xff;
}

let crcTable: Uint32Array | null = null;
export function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A time as MS-DOS keeps it in a ZIP entry. */
function dosTime(at: Date): { time: number; date: number } {
  return {
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | Math.floor(at.getSeconds() / 2),
    date: ((Math.max(1980, at.getFullYear()) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
  };
}

interface RawEntry {
  name: string;
  localOffset: number;
  /** The entry's central directory record as it was. */
  record: Uint8Array;
}

const unsupported = (why: string) => new ArchiveError('unsupported-format', `Longbox can’t write into this CBZ: ${why}`);

function readDirectory(zip: Uint8Array): { entries: RawEntry[]; cdOffset: number; comment: Uint8Array } {
  let eocd = -1;
  for (let i = zip.byteLength - 22; i >= Math.max(0, zip.byteLength - 22 - 0xffff); i--) {
    if (u32(zip, i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ArchiveError('corrupt', 'Could not find the ZIP directory. The file may be damaged or incomplete.');
  const disk = u16(zip, eocd + 4);
  const count = u16(zip, eocd + 10);
  const cdSize = u32(zip, eocd + 12);
  const cdOffset = u32(zip, eocd + 16);
  const commentLength = u16(zip, eocd + 20);
  if (disk !== 0 || u16(zip, eocd + 8) !== count) throw unsupported('it’s split over several files.');
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw unsupported('it uses ZIP64.');
  if (cdOffset + cdSize !== eocd) throw unsupported('it has data in unexpected places.');
  const entries: RawEntry[] = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > eocd || u32(zip, p) !== CDH_SIG) throw new ArchiveError('corrupt', 'The ZIP directory is damaged.');
    const nameLength = u16(zip, p + 28);
    const length = 46 + nameLength + u16(zip, p + 30) + u16(zip, p + 32);
    const localOffset = u32(zip, p + 42);
    if (u32(zip, p + 20) === 0xffffffff || u32(zip, p + 24) === 0xffffffff || localOffset === 0xffffffff) throw unsupported('it uses ZIP64.');
    if (u16(zip, p + 8) & 0x1) throw new ArchiveError('encrypted', 'This comic is password-protected, so Longbox can’t write into it.');
    const nameBytes = zip.subarray(p + 46, p + 46 + nameLength);
    entries.push({ name: new TextDecoder('utf-8').decode(nameBytes).replace(/\\/g, '/'), localOffset, record: zip.subarray(p, p + length) });
    p += length;
  }
  return { entries, cdOffset, comment: zip.subarray(eocd + 22, eocd + 22 + commentLength) };
}

/**
 * The CBZ with `xml` as its ComicInfo.xml. Throws an ArchiveError when the
 * file isn't a ZIP this can rewrite safely (split, ZIP64, encrypted).
 */
export function withComicInfo(zip: Uint8Array, xml: string, now = new Date()): Uint8Array {
  const { entries, cdOffset, comment } = readDirectory(zip);
  // Each entry runs from its local header to the next entry's (or the directory): that keeps
  // any data descriptor after its data without having to read it.
  const byOffset = [...entries].sort((a, b) => a.localOffset - b.localOffset);
  const spans = new Map<RawEntry, [number, number]>();
  byOffset.forEach((e, i) => {
    const end = i + 1 < byOffset.length ? byOffset[i + 1].localOffset : cdOffset;
    if (u32(zip, e.localOffset) !== LFH_SIG || end < e.localOffset) throw new ArchiveError('corrupt', `“${e.name}” is damaged inside the archive.`);
    spans.set(e, [e.localOffset, end]);
  });
  const kept = byOffset.filter((e) => !isComicInfoName(e.name));

  const data = new TextEncoder().encode(xml);
  const packed = deflateSync(data, { level: 9 });
  const crc = crc32(data);
  const name = new TextEncoder().encode('ComicInfo.xml');
  const { time, date } = dosTime(now);

  const keptBytes = kept.reduce((n, e) => n + spans.get(e)![1] - spans.get(e)![0], 0);
  const localLength = 30 + name.length + packed.length;
  const cdLength = kept.reduce((n, e) => n + e.record.length, 0) + 46 + name.length;
  const out = new Uint8Array(keptBytes + localLength + cdLength + 22 + comment.length);

  // The pages and everything else, as they were.
  let at = 0;
  const newOffsets = new Map<RawEntry, number>();
  for (const e of kept) {
    const [start, end] = spans.get(e)!;
    newOffsets.set(e, at);
    out.set(zip.subarray(start, end), at);
    at += end - start;
  }

  // The new ComicInfo.xml: deflated, its name in UTF-8.
  const infoOffset = at;
  put32(out, at, LFH_SIG);
  put16(out, at + 4, 20);
  put16(out, at + 6, 0x800);
  put16(out, at + 8, 8);
  put16(out, at + 10, time);
  put16(out, at + 12, date);
  put32(out, at + 14, crc);
  put32(out, at + 18, packed.length);
  put32(out, at + 22, data.length);
  put16(out, at + 26, name.length);
  put16(out, at + 28, 0);
  out.set(name, at + 30);
  out.set(packed, at + 30 + name.length);
  at += localLength;

  // The directory, in the order it had, with each entry's new place.
  const cdStart = at;
  for (const e of entries) {
    if (!newOffsets.has(e)) continue;
    out.set(e.record, at);
    put32(out, at + 42, newOffsets.get(e)!);
    at += e.record.length;
  }
  put32(out, at, CDH_SIG);
  put16(out, at + 4, 20);
  put16(out, at + 6, 20);
  put16(out, at + 8, 0x800);
  put16(out, at + 10, 8);
  put16(out, at + 12, time);
  put16(out, at + 14, date);
  put32(out, at + 16, crc);
  put32(out, at + 20, packed.length);
  put32(out, at + 24, data.length);
  put16(out, at + 28, name.length);
  put32(out, at + 42, infoOffset);
  out.set(name, at + 46);
  at += 46 + name.length;

  const total = kept.length + 1;
  put32(out, at, EOCD_SIG);
  put16(out, at + 8, total);
  put16(out, at + 10, total);
  put32(out, at + 12, at - cdStart);
  put32(out, at + 16, cdStart);
  put16(out, at + 20, comment.length);
  out.set(comment, at + 22);
  return out;
}
