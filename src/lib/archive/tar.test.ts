/** CBT (F8): reading a tar's entries from memory and through ranges. */
import { describe, expect, it } from 'vitest';
import { BufferSource } from './bytes';
import { detectFormat } from './detect';
import { listTar, tarEntryBytes, walkTar } from './tar';

const enc = new TextEncoder();

/** A tar header block for one entry (POSIX ustar). */
function header(name: string, size: number, type = '0', prefix = ''): Uint8Array {
  const h = new Uint8Array(512);
  h.set(enc.encode(name).subarray(0, 100), 0);
  h.set(enc.encode('0000644\0'), 100);
  h.set(enc.encode('0000000\0'), 108);
  h.set(enc.encode('0000000\0'), 116);
  h.set(enc.encode(`${size.toString(8).padStart(11, '0')}\0`), 124);
  h.set(enc.encode('00000000000\0'), 136);
  h[156] = type.charCodeAt(0);
  h.set(enc.encode('ustar\0'), 257);
  h.set(enc.encode('00'), 263);
  if (prefix) h.set(enc.encode(prefix), 345);
  h.set(enc.encode('        '), 148);
  let sum = 0;
  for (const b of h) sum += b;
  h.set(enc.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148);
  return h;
}

function tar(entries: Array<{ name: string; data?: Uint8Array; type?: string; prefix?: string }>): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const e of entries) {
    const data = e.data ?? new Uint8Array(0);
    parts.push(header(e.name, data.length, e.type, e.prefix));
    const padded = new Uint8Array(Math.ceil(data.length / 512) * 512);
    padded.set(data);
    parts.push(padded);
  }
  parts.push(new Uint8Array(1024));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

describe('CBT (F8)', () => {
  const page = (n: number) => new Uint8Array(700).fill(n);
  const longName = `${'a-very-long-folder-name/'.repeat(5)}page 003.jpg`;
  const archive = tar([
    { name: 'Saga', type: '5' },
    { name: 'p001.jpg', prefix: 'Saga', data: page(1) },
    { name: 'Saga/p002.jpg', data: page(2) },
    { name: '././@LongLink', type: 'L', data: enc.encode(`${longName}\0`) },
    { name: 'trimmed', data: page(3) },
    { name: 'ComicInfo.xml', data: enc.encode('<ComicInfo/>') },
  ]);

  it('is told apart by the ustar in its first header', () => {
    expect(detectFormat(archive.subarray(0, 512))).toBe('tar');
  });

  it('lists files with their full names, and slices out their bytes', async () => {
    const entries = await listTar(archive);
    expect(entries.map((e) => [e.name, e.isDir])).toEqual([
      ['Saga', true],
      ['Saga/p001.jpg', false],
      ['Saga/p002.jpg', false],
      [longName, false],
      ['ComicInfo.xml', false],
    ]);
    expect([...tarEntryBytes(archive, entries[2]).subarray(0, 3)]).toEqual([2, 2, 2]);
    expect(tarEntryBytes(archive, entries[2]).length).toBe(700);
  });

  it('stops walking when it has seen enough', async () => {
    const { entries, complete } = await walkTar(new BufferSource(archive), (seen) => seen.filter((e) => !e.isDir).length >= 2);
    expect(complete).toBe(false);
    expect(entries.map((e) => e.name)).toEqual(['Saga', 'Saga/p001.jpg', 'Saga/p002.jpg']);
  });

  it('refuses headers whose checksums don’t hold', async () => {
    const bad = archive.slice();
    bad[3] ^= 0xff;
    await expect(listTar(bad)).rejects.toMatchObject({ code: 'corrupt' });
  });
});

describe('CBT from someone who means harm', () => {
  /** A header whose size field says something a real tar never would. */
  function rawHeader(sizeField: string): Uint8Array {
    const h = new Uint8Array(512);
    h.set(enc.encode('evil.jpg'), 0);
    h.set(enc.encode(sizeField.padEnd(11, ' ').slice(0, 11) + '\0'), 124);
    h[156] = '0'.charCodeAt(0);
    h.set(enc.encode('ustar\0'), 257);
    h.set(enc.encode('        '), 148);
    let sum = 0;
    for (const b of h) sum += b;
    h.set(enc.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148);
    return h;
  }

  it('refuses a negative size instead of reading the same header forever', async () => {
    const bytes = new Uint8Array(4096);
    bytes.set(rawHeader('-1000'), 0);
    await expect(listTar(bytes)).rejects.toThrow(/damaged/);
    await expect(walkTar(new BufferSource(bytes), () => false)).rejects.toThrow(/damaged/);
  });

  it('refuses a size bigger than the file', async () => {
    const bytes = new Uint8Array(2048);
    bytes.set(rawHeader('77777777777'), 0);
    await expect(listTar(bytes)).rejects.toThrow(/damaged/);
  });
});
