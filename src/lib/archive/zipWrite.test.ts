import { strToU8, unzipSync, Zip, ZipDeflate, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { BufferSource } from './bytes';
import { readZipDirectory, readZipEntry } from './zip';
import { crc32, withComicInfo } from './zipWrite';

const page = (n: number) => new Uint8Array(2000).map((_, i) => (i * n) % 251);

async function read(zip: Uint8Array) {
  const src = new BufferSource(zip);
  const entries = await readZipDirectory(src);
  const out: Record<string, Uint8Array> = {};
  for (const e of entries) out[e.name] = await readZipEntry(src, e);
  return out;
}

describe('withComicInfo', () => {
  it('adds a ComicInfo.xml and keeps every page byte for byte', async () => {
    const original = zipSync({ '001.jpg': [page(1), { level: 0 }], '002.jpg': [page(2), { level: 6 }] }, { comment: 'scanned' });
    const xml = '<?xml version="1.0"?><ComicInfo><Series>Saga</Series></ComicInfo>';
    const updated = withComicInfo(original, xml);
    const files = await read(updated);
    expect(Object.keys(files)).toEqual(['001.jpg', '002.jpg', 'ComicInfo.xml']);
    expect(files['001.jpg']).toEqual(page(1));
    expect(files['002.jpg']).toEqual(page(2));
    expect(new TextDecoder().decode(files['ComicInfo.xml'])).toBe(xml);
    // Another ZIP reader agrees, checksums included.
    const other = unzipSync(updated);
    expect(new TextDecoder().decode(other['ComicInfo.xml'])).toBe(xml);
    expect(other['002.jpg']).toEqual(page(2));
  });

  it('replaces the ComicInfo.xml already there', async () => {
    const original = zipSync({ 'ComicInfo.xml': strToU8('<ComicInfo><Series>Old</Series></ComicInfo>'), 'p/001.png': page(3) });
    const updated = withComicInfo(original, '<ComicInfo><Series>New</Series></ComicInfo>');
    const files = await read(updated);
    expect(Object.keys(files).sort()).toEqual(['ComicInfo.xml', 'p/001.png']);
    expect(new TextDecoder().decode(files['ComicInfo.xml'])).toContain('New');
    expect(files['p/001.png']).toEqual(page(3));
  });

  it('keeps entries written as a stream, with data descriptors after their data', async () => {
    const chunks: Uint8Array[] = [];
    const zip = new Zip((err, chunk) => {
      if (err) throw err;
      chunks.push(chunk);
    });
    for (const n of [1, 2]) {
      const f = new ZipDeflate(`00${n}.jpg`, { level: 6 });
      zip.add(f);
      f.push(page(n), true);
    }
    zip.end();
    const original = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    chunks.reduce((at, c) => (original.set(c, at), at + c.length), 0);
    const files = await read(withComicInfo(original, '<ComicInfo/>'));
    expect(files['001.jpg']).toEqual(page(1));
    expect(files['002.jpg']).toEqual(page(2));
    expect(Object.keys(files)).toContain('ComicInfo.xml');
  });

  it('turns away what it can’t rewrite safely', () => {
    expect(() => withComicInfo(strToU8('not a zip at all, just text'), '<ComicInfo/>')).toThrow(/ZIP directory/);
  });

  it('computes the standard CRC-32', () => {
    expect(crc32(strToU8('123456789')).toString(16)).toBe('cbf43926');
  });
});
