/**
 * The cover of a comic when Longbox has the whole file: the first page in
 * reading order, the page count, and ComicInfo.xml when it's stored ahead of
 * that page. Used when a cover can't be pulled from the start of the file
 * alone, and shares its format checks with the reader.
 */
import { BufferSource } from './bytes';
import { detectFormat, DETECT_BYTES } from './detect';
import { sniffImage } from './imageInfo';
import { decodeXmlBytes, findComicInfo, sortPages } from './peek';
import { extractRar, listRar } from './rar';
import { extract7z } from './sevenZip';
import { listTar, tarEntryBytes } from './tar';
import { ArchiveError, formatError } from './errors';
import { readZipDirectory, readZipEntry } from './zip';

export interface WholeCover {
  name: string;
  bytes: Uint8Array;
  mime: string;
  pages: number;
  comicInfoXml: string | null;
}

/** Why Longbox can't read a file of this format, or null when it can. */
export { formatError };

const noImages = () => new ArchiveError('empty', 'This archive has no images in it.');

export async function coverFromArchive(data: ArrayBuffer): Promise<WholeCover> {
  const format = detectFormat(new Uint8Array(data, 0, Math.min(DETECT_BYTES, data.byteLength)));
  const unreadable = formatError(format);
  if (unreadable) throw unreadable;
  if (format === 'pdf') throw new ArchiveError('unsupported-format', 'A PDF’s cover is drawn on the page, not here.');

  if (format === 'tar') {
    const bytes = new Uint8Array(data);
    const list = (await listTar(bytes)).filter((e) => !e.isDir);
    const pages = sortPages(list.map((e) => e.name));
    if (!pages.length) throw noImages();
    const ci = findComicInfo(list.map((e) => e.name));
    const entry = list.find((e) => e.name === pages[0])!;
    const cover = tarEntryBytes(bytes, entry).slice();
    const comicInfoXml = ci ? decodeXmlBytes(tarEntryBytes(bytes, list.find((e) => e.name === ci)!)) : null;
    return { name: pages[0], bytes: cover, mime: sniffImage(cover, pages[0]).mime, pages: pages.length, comicInfoXml };
  }

  if (format === '7z') {
    // 7-Zip unpacks it all; only the first page and ComicInfo.xml are kept.
    let first: string | undefined;
    const isInfo = (name: string) => /(^|\/)comicinfo\.xml$/i.test(name);
    const { names, files } = await extract7z(data, (name, all) => {
      first ??= sortPages(all)[0];
      return name === first || isInfo(name);
    });
    const cover = files.find((f) => f.name === first);
    if (!first || !cover) throw noImages();
    const ci = files.find((f) => isInfo(f.name));
    return { name: first, bytes: cover.bytes, mime: sniffImage(cover.bytes, first).mime, pages: sortPages(names).length, comicInfoXml: ci ? decodeXmlBytes(ci.bytes) : null };
  }

  if (format === 'zip') {
    const src = new BufferSource(new Uint8Array(data));
    const list = (await readZipDirectory(src)).filter((e) => !e.isDir);
    const names = list.map((e) => e.name);
    const pages = sortPages(names);
    if (!pages.length) throw noImages();
    const ciName = findComicInfo(names);
    let comicInfoXml: string | null = null;
    if (ciName) {
      try {
        comicInfoXml = decodeXmlBytes(await readZipEntry(src, list.find((e) => e.name === ciName)!));
      } catch {
        comicInfoXml = null;
      }
    }
    const bytes = await readZipEntry(src, list.find((e) => e.name === pages[0])!);
    return { name: pages[0], bytes, mime: sniffImage(bytes, pages[0]).mime, pages: pages.length, comicInfoXml };
  }

  const listing = await listRar(data);
  const pages = sortPages(listing.names);
  if (!pages.length) throw noImages();
  const ciName = findComicInfo(listing.names);
  let cover: { name: string; bytes: Uint8Array } | null = null;
  let comicInfoXml: string | null = null;
  // Stop as soon as the first page is out: in a solid archive everything after
  // it would have to be decompressed just to reach a ComicInfo.xml at the end.
  await extractRar(
    data,
    (n) => n === pages[0] || n === ciName,
    (f) => {
      if (f.name === ciName) comicInfoXml = decodeXmlBytes(f.bytes);
      else cover ??= f;
    },
    () => cover != null,
    8,
  );
  if (!cover) throw new ArchiveError('corrupt', 'The first page couldn’t be unpacked. The archive may be damaged.');
  const found: { name: string; bytes: Uint8Array } = cover;
  return { name: found.name, bytes: found.bytes, mime: sniffImage(found.bytes, found.name).mime, pages: pages.length, comicInfoXml };
}
