/** CB7 (F8): 7-Zip in WebAssembly unpacks a comic, and says plainly when it can't. */
import { readFileSync } from 'node:fs';
import SevenZipWasm from 'sevenzip-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { extract7z, setSevenZipWasmLoader } from './sevenZip';

const WASM = new URL('../../../node_modules/sevenzip-wasm/sevenzip-wasm.wasm', import.meta.url);

type Fs = { mkdir(p: string): void; writeFile(p: string, d: Uint8Array | string): void; readFile(p: string): Uint8Array };

/** A .7z made by 7-Zip itself from these files. */
async function make(files: Record<string, Uint8Array | string>, args: string[] = []): Promise<ArrayBuffer> {
  const sz = (await (SevenZipWasm as (o: object) => Promise<unknown>)({ print: () => {}, printErr: () => {} })) as { FS: Fs; callMain(a: string[]): number };
  sz.FS.mkdir('/in');
  for (const [name, data] of Object.entries(files)) {
    const parts = name.split('/');
    for (let i = 1; i < parts.length; i++) {
      try {
        sz.FS.mkdir(`/in/${parts.slice(0, i).join('/')}`);
      } catch {
        /* there already */
      }
    }
    sz.FS.writeFile(`/in/${name}`, data);
  }
  expect(sz.callMain(['a', '-t7z', ...args, '/out.7z', '/in/*'])).toBe(0);
  return sz.FS.readFile('/out.7z').slice().buffer as ArrayBuffer;
}

beforeAll(() => setSevenZipWasmLoader(async () => readFileSync(WASM).buffer as ArrayBuffer));

describe('CB7 (F8)', () => {
  it('unpacks every file, in folders and with any name', async () => {
    const arc = await make({ 'Saga 001/p001.jpg': new Uint8Array([1, 2, 3]), 'Saga 001/p002.jpg': new Uint8Array([4]), 'ComicInfo.xml': '<ComicInfo/>', 'Ünï côde.png': new Uint8Array([9]) });
    const { files: out, names } = await extract7z(arc);
    expect(names.sort()).toEqual(['ComicInfo.xml', 'Saga 001/p001.jpg', 'Saga 001/p002.jpg', 'Ünï côde.png']);
    expect(out.map((f) => f.name).sort()).toEqual(['ComicInfo.xml', 'Saga 001/p001.jpg', 'Saga 001/p002.jpg', 'Ünï côde.png']);
    expect([...out.find((f) => f.name === 'Saga 001/p001.jpg')!.bytes]).toEqual([1, 2, 3]);
  });

  it('hands over only the files asked for', async () => {
    const arc = await make({ 'a.jpg': new Uint8Array([1]), 'b.jpg': new Uint8Array([2]) });
    expect((await extract7z(arc, (n) => n === 'b.jpg')).files.map((f) => f.name)).toEqual(['b.jpg']);
  });

  it('says a password-protected or damaged one can’t be opened', async () => {
    await expect(extract7z(await make({ 'a.jpg': new Uint8Array(500).fill(7) }, ['-psecret']))).rejects.toMatchObject({ code: 'encrypted' });
    await expect(extract7z(await make({ 'a.jpg': new Uint8Array(500).fill(7) }, ['-psecret', '-mhe=on']))).rejects.toMatchObject({ code: 'corrupt' });
    const damaged = new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4, 1, 2, 3, 4, 5, 6, 7, 8]).buffer;
    await expect(extract7z(damaged)).rejects.toMatchObject({ code: 'corrupt' });
  });
});
