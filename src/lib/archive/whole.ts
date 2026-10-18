/**
 * The cover of a comic when Longbox has the whole file: the first page in
 * reading order, the page count, and ComicInfo.xml when it's stored ahead of
 * that page. Used when a cover can't be pulled from the start of the file
 * alone, and shares its format checks with the reader.
 */
import { BufferSource } from './bytes';
import { detectFormat, formatName, type ArchiveFormat } from './detect';
import { sniffImage } from './imageInfo';
import { decodeXmlBytes, findComicInfo, sortPages } from './peek';
import { extractRar, listRar } from './rar';
import { ArchiveError, readZipDirectory, readZipEntry } from './zip';

export interface WholeCover {
  name: string;
  bytes: Uint8Array;
  mime: string;
  pages: number;
  comicInfoXml: string | null;
}

/** Why Longbox can't read a file of this format, or null when it can. */
export function formatError(format: ArchiveFormat): ArchiveError | null {
  if (format === 'zip' || format === 'rar4' || format === 'rar5') return null;
  if (format === '7z') return new ArchiveError('unsupported-format', 'This is a CB7 (7-Zip) file. Longbox reads CBR and CBZ; converting it to CBZ will make it readable.');
  if (format === 'pdf') return new ArchiveError('unsupported-format', 'This file is a PDF, not a comic archive.');
  return new ArchiveError('not-archive', `Longbox doesn’t recognise this file (${formatName(format)}). It may be damaged or still uploading.`);
}

const noImages = () => new ArchiveError('empty', 'This archive has no images in it.');

export async function coverFromArchive(data: ArrayBuffer): Promise<WholeCover> {
  const format = detectFormat(new Uint8Array(data, 0, Math.min(16, data.byteLength)));
  const unreadable = formatError(format);
  if (unreadable) throw unreadable;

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
