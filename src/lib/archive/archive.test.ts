import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseComicInfo } from '../comicInfo';
import { BufferSource, RangedSource } from './bytes';
import { detectFormat, isImageName } from './detect';
import { sniffImage } from './imageInfo';
import { peekComic } from './peek';
import { coverFromArchive } from './whole';
import { extractFirstFromRar, extractRar, listRar, setUnrarWasmLoader, walkRarHeaders } from './rar';
import { readZipDirectory, readZipEntry } from './zip';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.resolve(HERE, '../../../e2e/fixtures');
const OUT = path.join(FIXTURES, 'out/archives');
const SAMPLES = path.join(FIXTURES, 'rarfile-samples');
const haveFixtures = existsSync(OUT);

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(file));
}
function buf(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer;
}
function ranged(bytes: Uint8Array) {
  return new RangedSource(bytes.byteLength, async (start, end) => bytes.slice(start, end));
}
const rarFirst = (prefix: ArrayBuffer, want: 'image' | 'comicinfo') =>
  extractFirstFromRar(prefix, want === 'comicinfo' ? (n) => /comicinfo\.xml$/i.test(n) : isImageName);

beforeAll(() => {
  setUnrarWasmLoader(async () => buf(load(path.resolve('node_modules/node-unrar-js/esm/js/unrar.wasm'))));
});

describe.skipIf(!haveFixtures)('ZIP (CBZ)', () => {
  it.each(['zip_deflate.cbz', 'zip_store.cbz', 'zip64.cbz', 'zip_subdir.cbz', 'misnamed_zip.cbr'])('reads every entry of %s byte-for-byte', async (name) => {
    const file = path.join(OUT, name);
    const bytes = load(file);
    expect(detectFormat(bytes)).toBe('zip');
    const src = new BufferSource(bytes);
    const entries = await readZipDirectory(src);
    const expected = execFileSync('unzip', ['-Z1', file]).toString().trim().split('\n');
    expect(entries.map((e) => e.name)).toEqual(expected);
    for (const e of entries.filter((x) => !x.isDir)) {
      const data = await readZipEntry(src, e);
      expect(Buffer.from(data).equals(execFileSync('unzip', ['-p', file, e.name], { maxBuffer: 64 << 20 }))).toBe(true);
    }
  });

  it('peeks a CBZ cover and ComicInfo with a handful of ranged reads', async () => {
    const bytes = load(path.join(OUT, 'zip_deflate.cbz'));
    const src = ranged(bytes);
    const peek = await peekComic(src, rarFirst);
    expect(peek.format).toBe('zip');
    expect(peek.pageCount).toBe(5);
    expect(peek.cover?.name).toBe('Zip_Deflate_000.jpg');
    expect(Buffer.from(peek.cover!.bytes).equals(execFileSync('unzip', ['-p', path.join(OUT, 'zip_deflate.cbz'), 'Zip_Deflate_000.jpg']))).toBe(true);
    const info = parseComicInfo(peek.comicInfoXml!)!;
    expect(info.series).toBe('Test Series');
    expect(info.creators.writer).toEqual(['Ann Writer', 'Bob Writer']);
    expect(src.requests).toBeLessThanOrEqual(4);
  });
});

const RAR_FIXTURES: Array<[string, string[]]> = [
  ['rar4.cbr', [0, 1, 2, 3, 4].map((i) => `Rar_Four_00${i}.jpg`)],
  ['rar4_info.cbr', ['ComicInfo.xml', ...[0, 1, 2, 3].map((i) => `Rar_Four_Info_00${i}.jpg`)]],
  ['rar4_unicode.cbr', ['Página 01.jpg', 'Página 02 ñ.jpg', 'ページ 03.jpg']],
  ['rar5.cbr', [...[0, 1, 2, 3, 4].map((i) => `Rar_Five_00${i}.jpg`), 'ComicInfo.xml']],
  ['rar5_solid.cbr', [0, 1, 2, 3, 4].map((i) => `Rar_Five_Solid_00${i}.jpg`)],
  ['rar5_info_first.cbr', ['ComicInfo.xml', ...[0, 1, 2, 3].map((i) => `Rar_Five_Info_First_00${i}.jpg`)]],
  ['rar5_solid_info_first.cbr', ['ComicInfo.xml', ...[0, 1, 2, 3].map((i) => `Rar_Five_Solid_Info_First_00${i}.jpg`)]],
];

describe.skipIf(!haveFixtures)('RAR (CBR)', () => {
  it.each(RAR_FIXTURES)('walks the headers of %s', (name, expected) => {
    const bytes = load(path.join(OUT, name));
    const walk = walkRarHeaders(bytes);
    expect(walk.entries.filter((e) => !e.isDir).map((e) => e.name)).toEqual(expected);
    expect(walk.complete).toBe(true);
    expect(walk.solid).toBe(name.includes('solid'));
  });

  it('points at the exact data of stored RAR4 entries', () => {
    const file = path.join(OUT, 'rar4.cbr');
    const bytes = load(file);
    const first = walkRarHeaders(bytes).entries[0];
    const data = bytes.subarray(first.dataOffset, first.dataOffset + first.packSize);
    expect(Buffer.from(data).equals(execFileSync('unrar', ['p', '-inul', file, first.name]))).toBe(true);
  });

  it.each(RAR_FIXTURES)('lists and extracts %s with unrar', async (name, expected) => {
    const file = path.join(OUT, name);
    const bytes = load(file);
    const listing = await listRar(buf(bytes));
    expect(listing.names).toEqual(expected);
    const got: string[] = [];
    await extractRar(buf(bytes), isImageName, (f) => {
      got.push(f.name);
      expect(sniffImage(f.bytes, f.name)).toEqual({ mime: 'image/jpeg', width: 900, height: 1350 });
      if (/^[\x20-\x7e]+$/.test(f.name)) {
        expect(Buffer.from(f.bytes).equals(execFileSync('unrar', ['p', '-inul', file, f.name]))).toBe(true);
      }
    });
    expect(got).toEqual(expected.filter(isImageName));
  });

  it.each([
    ['rar4.cbr', 'Rar_Four_000.jpg'],
    ['rar4_info.cbr', 'Rar_Four_Info_000.jpg'],
    ['rar4_unicode.cbr', 'Página 01.jpg'],
    ['rar5.cbr', 'Rar_Five_000.jpg'],
    ['rar5_solid.cbr', 'Rar_Five_Solid_000.jpg'],
    ['rar5_info_first.cbr', 'Rar_Five_Info_First_000.jpg'],
  ])('peeks the cover of %s without the whole file', async (name, coverName) => {
    const bytes = load(path.join(OUT, name));
    const src = ranged(bytes);
    const peek = await peekComic(src, rarFirst);
    expect(peek.needsFullDownload).toBe(false);
    expect(peek.cover?.name).toBe(coverName);
    expect(sniffImage(peek.cover!.bytes).width).toBe(900);
    expect(src.bytesFetched).toBeLessThan(bytes.byteLength);
  });

  it('picks up ComicInfo.xml stored ahead of the first page', async () => {
    for (const name of ['rar5_info_first.cbr', 'rar4_info.cbr']) {
      const peek = await peekComic(ranged(load(path.join(OUT, name))), rarFirst);
      expect(parseComicInfo(peek.comicInfoXml!)?.creators.writer).toEqual(['Ann Writer', 'Bob Writer']);
      expect(peek.cover).not.toBeNull();
    }
  });

  it('reads the start of a solid archive whole to reach a first page behind other files', async () => {
    const bytes = load(path.join(OUT, 'rar5_solid_info_first.cbr'));
    const src = ranged(bytes);
    const peek = await peekComic(src, rarFirst);
    expect(peek.needsFullDownload).toBe(false);
    expect(peek.cover?.name).toBe('Rar_Five_Solid_Info_First_000.jpg');
    expect(sniffImage(peek.cover!.bytes).width).toBe(900);
    expect(parseComicInfo(peek.comicInfoXml!)?.series).toBe('Test Series');
    expect(src.bytesFetched).toBeLessThan(bytes.byteLength * 0.6);
  });

  it('asks for the whole file when the first page is buried behind many other files', async () => {
    const bytes = load(path.join(OUT, 'rar5_notes_first.cbr'));
    const src = ranged(bytes);
    const peek = await peekComic(src, rarFirst);
    expect(peek.cover).toBeNull();
    expect(peek.needsFullDownload).toBe(true);
    expect(src.requests).toBeLessThanOrEqual(16);
  });

  it('extracts ComicInfo.xml from a CBR', async () => {
    const bytes = load(path.join(OUT, 'rar5.cbr'));
    let xml = '';
    await extractRar(buf(bytes), (n) => /comicinfo\.xml$/i.test(n), (f) => (xml = new TextDecoder().decode(f.bytes)));
    expect(parseComicInfo(xml)?.series).toBe('Test Series');
  });
});

describe('RAR 3.x samples from the rarfile project', () => {
  it.each([
    ['rar3-solid.rar', ['stest1.txt', 'stest2.txt'], true],
    ['unicode.rar', ['уииоотивл.txt', '𝐀𝐁𝐁𝐂.txt'], false],
    ['unicode2.rar', ['𝐀𝐁𝐁𝐂.txt', 'уииоотивл.txt'], false],
    ['rar5-solid.rar', ['stest1.txt', 'stest2.txt'], true],
  ] as const)('walks %s', (name, expected, solid) => {
    const walk = walkRarHeaders(load(path.join(SAMPLES, name)));
    expect(walk.entries.map((e) => e.name)).toEqual(expected);
    expect(walk.solid || walk.entries.length > 1).toBe(true);
    if (solid) expect(walk.entries.length).toBe(2);
  });

  it('decodes RAR3 compressed Unicode names inside folders', () => {
    const walk = walkRarHeaders(load(path.join(SAMPLES, 'rar3-subdirs.rar')));
    const files = walk.entries.filter((e) => !e.isDir).map((e) => e.name);
    expect(files).toContain('sub/üȵĩöḋè/file.txt');
    expect(files).toContain('sub/with space/long fn.txt');
    expect(walk.entries.filter((e) => e.isDir).length).toBe(6);
  });

  it.each(['rar3-solid.rar', 'rar5-solid.rar'])('unpacks the second file of %s from just the start of it', async (name) => {
    const bytes = load(path.join(SAMPLES, name));
    const second = walkRarHeaders(bytes).entries[1];
    const end = second.dataOffset + second.packSize;
    expect(end).toBeLessThan(bytes.byteLength);
    const file = await extractFirstFromRar(buf(bytes.subarray(0, end)), (n) => n === 'stest2.txt');
    expect(file?.bytes.byteLength).toBe(2048);
  });

  it('extracts the second file of a RAR3 solid archive', async () => {
    const bytes = load(path.join(SAMPLES, 'rar3-solid.rar'));
    const names: string[] = [];
    await extractRar(buf(bytes), () => true, (f) => {
      names.push(f.name);
      expect(f.bytes.byteLength).toBe(2048);
    });
    expect(names).toEqual(['stest1.txt', 'stest2.txt']);
  });
});

describe.skipIf(!haveFixtures)('covers from whole files', () => {
  it.each([
    ['zip_deflate.cbz', 'Zip_Deflate_000.jpg', 5, true],
    ['zip_store.cbz', 'Zip_Store_000.jpg', 4, true],
    ['misnamed_zip.cbr', 'Misnamed_000.jpg', 3, false],
    ['rar4.cbr', 'Rar_Four_000.jpg', 5, false],
    ['rar4_info.cbr', 'Rar_Four_Info_000.jpg', 4, true],
    ['rar5.cbr', 'Rar_Five_000.jpg', 5, false],
    ['rar5_solid_info_first.cbr', 'Rar_Five_Solid_Info_First_000.jpg', 4, true],
    ['rar5_notes_first.cbr', 'Rar_Five_Notes_First_000.jpg', 4, false],
  ] as const)('finds the first page of %s', async (name, cover, pages, hasInfo) => {
    const result = await coverFromArchive(buf(load(path.join(OUT, name))));
    expect(result.name).toBe(cover);
    expect(result.pages).toBe(pages);
    expect(result.mime).toBe('image/jpeg');
    expect(sniffImage(result.bytes).width).toBe(900);
    expect(result.comicInfoXml != null).toBe(hasInfo);
  });

  it('explains files it can’t read', async () => {
    await expect(coverFromArchive(buf(new TextEncoder().encode('%PDF-1.7 not a comic')))).rejects.toMatchObject({ code: 'unsupported-format' });
    await expect(coverFromArchive(buf(new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4])))).rejects.toMatchObject({ code: 'unsupported-format' });
    await expect(coverFromArchive(buf(new Uint8Array(64)))).rejects.toMatchObject({ code: 'not-archive' });
  });
});

describe('sniffImage', () => {
  it('reads PNG, GIF and WebP headers', () => {
    const png = new Uint8Array(32);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 3, 0x84, 0, 0, 5, 0x46]);
    expect(sniffImage(png)).toEqual({ mime: 'image/png', width: 900, height: 1350 });
    const gif = new Uint8Array(16);
    gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x84, 0x03, 0x46, 0x05]);
    expect(sniffImage(gif)).toEqual({ mime: 'image/gif', width: 900, height: 1350 });
    const webp = new Uint8Array(32);
    webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58]);
    webp.set([0x83, 0x03, 0x00, 0x45, 0x05, 0x00], 24);
    expect(sniffImage(webp)).toEqual({ mime: 'image/webp', width: 900, height: 1350 });
  });
});
