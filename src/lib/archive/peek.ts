/**
 * Look inside a comic without downloading all of it: the cover, ComicInfo.xml
 * and the page count for CBZ; the cover for CBR. Works over any ByteSource, so
 * the same code runs against Dropbox (ranged requests) and local test files.
 */
import { naturalCompare } from '../naturalSort';
import type { ByteSource } from './bytes';
import { detectFormat, isImageName, type ArchiveFormat } from './detect';
import { rarFormatOf, stripRar5Locator, walkRarBlocks, type RarEntry } from './rarHeaders';
import { readZipDirectory, readZipEntry, ArchiveError } from './zip';
import { mimeFromName } from './imageInfo';

export interface PeekResult {
  format: ArchiveFormat;
  cover: { name: string; bytes: Uint8Array; mime: string } | null;
  comicInfoXml: string | null;
  pageCount: number | null;
  /** True when the cover could not be found cheaply and needs the whole file. */
  needsFullDownload: boolean;
}

/** What to pull out of the start of a RAR: its first image, its ComicInfo.xml, or one file by name. */
export type RarWant = 'image' | 'comicinfo' | { name: string };

export type RarFirstExtractor = (archivePrefix: ArrayBuffer, want: RarWant) => Promise<{ name: string; bytes: Uint8Array } | null>;

const HEADER_CHUNK = 64 * 1024;
/** Covers bigger than this aren't worth a partial fetch; fall back instead. */
const MAX_COVER_BYTES = 24 * 1024 * 1024;
/** How much of a solid archive's start Longbox will read to reach its first page. */
const MAX_SOLID_PREFIX = 48 * 1024 * 1024;
/** Header reads Longbox will make to list a CBR whose pages are stored out of order. */
const MAX_LIST_ROUNDS = 300;

/** The page number a file name ends with: 5 for "Saga 054-005.jpg" or "p05a.png", none for "cover.jpg". */
function trailingNumber(name: string): number | null {
  const base = name.slice(name.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
  const m = /(\d+)[a-z]?$/i.exec(base);
  return m ? parseInt(m[1], 10) : null;
}

export function sortPages(names: string[]): string[] {
  return names.filter(isImageName).sort(naturalCompare);
}

export function findComicInfo(names: string[]): string | null {
  const hits = names.filter((n) => /(^|\/)comicinfo\.xml$/i.test(n));
  if (!hits.length) return null;
  return hits.sort((a, b) => a.split('/').length - b.split('/').length)[0];
}

export async function peekComic(src: ByteSource, extractRarFirst: RarFirstExtractor): Promise<PeekResult> {
  const head = await src.read(0, Math.min(src.size, HEADER_CHUNK));
  const format = detectFormat(head);
  if (format === 'zip') return peekZip(src);
  if (format === 'rar4' || format === 'rar5') return peekRar(src, head, extractRarFirst);
  return { format, cover: null, comicInfoXml: null, pageCount: null, needsFullDownload: false };
}

async function peekZip(src: ByteSource): Promise<PeekResult> {
  const entries = (await readZipDirectory(src)).filter((e) => !e.isDir);
  const pages = sortPages(entries.map((e) => e.name));
  const ciName = findComicInfo(entries.map((e) => e.name));
  let comicInfoXml: string | null = null;
  if (ciName) {
    const entry = entries.find((e) => e.name === ciName)!;
    if (entry.size < 2 * 1024 * 1024) {
      comicInfoXml = decodeXmlBytes(await readZipEntry(src, entry));
    }
  }
  let cover: PeekResult['cover'] = null;
  if (pages.length) {
    const entry = entries.find((e) => e.name === pages[0])!;
    if (entry.compressedSize <= MAX_COVER_BYTES) {
      cover = { name: entry.name, bytes: await readZipEntry(src, entry), mime: mimeFromName(entry.name) };
    }
  }
  return { format: 'zip', cover, comicInfoXml, pageCount: pages.length, needsFullDownload: !cover && pages.length > 0 };
}

async function peekRar(src: ByteSource, head: Uint8Array, extractRarFirst: RarFirstExtractor): Promise<PeekResult> {
  const format = rarFormatOf(head);
  const chunks: Array<{ start: number; bytes: Uint8Array }> = [{ start: 0, bytes: head }];
  let pos = format === 'rar5' ? 8 : 7;
  let solid = false;
  const seen: RarEntry[] = [];
  const pagesSeen = () => seen.filter((e) => !e.isDir && isImageName(e.name));
  // The cover is the first page by name. Most CBRs store their pages in that
  // order, which shows by the second page: then the first page stored is the
  // cover. A later page stored first means they're out of order, and every
  // header is read to find the first page by name.
  let listAll = false;
  let complete = false;

  for (let round = 0; round < (listAll ? MAX_LIST_ROUNDS : 16) && pos < src.size; round++) {
    const chunk = round === 0 ? head : await src.read(pos, HEADER_CHUNK);
    const chunkStart = round === 0 ? 0 : pos;
    if (round > 0) chunks.push({ start: chunkStart, bytes: chunk });
    const walk = walkRarBlocks(chunk, format, chunkStart, pos);
    solid = solid || walk.solid;
    if (walk.encryptedHeaders) throw new ArchiveError('encrypted', 'This comic is password-protected, which Longbox can’t open.');
    seen.push(...walk.entries);
    complete = walk.complete;
    if (!listAll) {
      const [first, second] = pagesSeen();
      if (first && (trailingNumber(first.name) ?? 0) >= 2) listAll = true;
      else if (first && second) {
        if (naturalCompare(second.name, first.name) < 0) listAll = true;
        else break;
      }
    }
    if (walk.complete || walk.stoppedAt <= pos) break;
    pos = walk.stoppedAt;
  }

  const pages = pagesSeen();
  // Listed in full, the first by name; listing cut short, the whole file decides.
  const target: RarEntry | null = listAll ? (complete ? (pages.sort((a, b) => naturalCompare(a.name, b.name))[0] ?? null) : null) : (pages[0] ?? null);
  const firstStored = seen.find((e) => !e.isDir && isImageName(e.name)) ?? null;

  const result: PeekResult = { format, cover: null, comicInfoXml: null, pageCount: null, needsFullDownload: true };
  if (!target || target.packSize > MAX_COVER_BYTES) return result;
  const earlierFiles = seen.filter((e) => !e.isDir && e.headerOffset < target!.headerOffset);
  // In a solid archive every earlier file has to be decompressed on the way to
  // the first page, so read the start of the archive whole. What sits ahead of
  // the first page is usually small: a ComicInfo.xml or a note.
  const contiguous = solid && earlierFiles.length > 0;
  const targetEnd = target.dataOffset + target.packSize;
  if (contiguous) {
    if (targetEnd > MAX_SOLID_PREFIX) return result;
    await src.read(0, targetEnd); // one request; the reads below come from it
  }

  /**
   * The archive from byte 0 to the end of `entry`. Non-solid archives only need
   * the headers and that entry's data (unrar skips the rest), so the gaps stay empty.
   */
  const prefixUpTo = async (entry: RarEntry): Promise<ArrayBuffer> => {
    const end = entry.dataOffset + entry.packSize;
    const prefix = new Uint8Array(end);
    if (contiguous) {
      prefix.set(await src.read(0, end));
    } else {
      for (const c of chunks) {
        if (c.start >= end) continue;
        prefix.set(c.bytes.subarray(0, Math.min(c.bytes.byteLength, end - c.start)), c.start);
      }
      const covered = chunks.some((c) => c.start <= entry.dataOffset && c.start + c.bytes.byteLength >= end);
      if (!covered) prefix.set(await src.read(entry.dataOffset, entry.packSize), entry.dataOffset);
    }
    stripRar5Locator(prefix);
    return prefix.buffer;
  };

  // ComicInfo.xml stored ahead of the first page comes along for free.
  const ci = earlierFiles.find((e) => /(^|\/)comicinfo\.xml$/i.test(e.name));
  if (ci && ci.packSize < 1024 * 1024) {
    try {
      const xml = await extractRarFirst(await prefixUpTo(ci), 'comicinfo');
      if (xml) result.comicInfoXml = decodeXmlBytes(xml.bytes);
    } catch {
      /* the cover matters more */
    }
  }

  // The first image stored is simply the first one unrar meets; any other is asked for by name.
  const file = await extractRarFirst(await prefixUpTo(target), target === firstStored ? 'image' : { name: target.name });
  if (!file) return result;
  return {
    format,
    cover: { name: file.name, bytes: file.bytes, mime: mimeFromName(file.name) },
    comicInfoXml: result.comicInfoXml,
    pageCount: null,
    needsFullDownload: false,
  };
}

/** Decode a ComicInfo.xml payload that may be UTF-16 or carry a BOM. */
export function decodeXmlBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}
