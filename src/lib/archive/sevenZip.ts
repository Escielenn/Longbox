/**
 * CB7: comics in a 7-Zip archive, unpacked by 7-Zip itself compiled to
 * WebAssembly (sevenzip-wasm), loaded the first time a CB7 opens. Each
 * archive gets a fresh copy of 7-Zip: one that hits an error can't be used
 * again.
 */
import SevenZipWasm from 'sevenzip-wasm';
import { blobFromBytes, blobToBuffer } from '../bigBlob';
import { ArchiveError } from './errors';

type Emscripten = {
  FS: {
    writeFile(path: string, data: Uint8Array): void;
    readFile(path: string): Uint8Array;
    readdir(path: string): string[];
    stat(path: string): { mode: number };
    isDir(mode: number): boolean;
    unlink(path: string): void;
    mkdir(path: string): void;
    mount(type: unknown, opts: unknown, at: string): void;
    filesystems: Record<string, unknown>;
  };
  callMain(args: string[]): number;
};

let compiled: Promise<WebAssembly.Module> | null = null;
let wasmLoader: (() => Promise<ArrayBuffer>) | null = null;

/** Tell the 7-Zip code how to load its .wasm (a fetch in the browser, a file read in tests). */
export function setSevenZipWasmLoader(loader: () => Promise<ArrayBuffer>): void {
  wasmLoader = loader;
  compiled = null;
}

function module(): Promise<WebAssembly.Module> {
  if (!wasmLoader) return Promise.reject(new Error('7-Zip’s WebAssembly loader isn’t set up.'));
  compiled ??= wasmLoader().then((bytes) => WebAssembly.compile(bytes));
  return compiled;
}

async function sevenZip(log: string[]): Promise<Emscripten> {
  const mod = await module();
  const factory = SevenZipWasm as unknown as (opts: Record<string, unknown>) => Promise<Emscripten>;
  return factory({
    print: () => undefined,
    printErr: (line: string) => log.push(line),
    instantiateWasm(imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) {
      void WebAssembly.instantiate(mod, imports).then((instance) => receive(instance, mod));
      return {};
    },
  });
}

/** Every file under a folder of 7-Zip's in-memory disk, as archive names. */
function files(sz: Emscripten, dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const name of sz.FS.readdir(dir)) {
    if (name === '.' || name === '..') continue;
    const path = `${dir}/${name}`;
    if (sz.FS.isDir(sz.FS.stat(path).mode)) out.push(...files(sz, path, `${prefix}${name}/`));
    else out.push(`${prefix}${name}`);
  }
  return out;
}

function failure(log: string[], err?: unknown): ArchiveError {
  const said = log.join('\n');
  if (/wrong password|encrypted/i.test(said)) return new ArchiveError('encrypted', 'This comic is password-protected, which Longbox can’t open.');
  if (/is not archive|unexpected end|headers error|data error|crc failed/i.test(said)) return new ArchiveError('corrupt', 'This CB7 couldn’t be unpacked. It may be damaged or still uploading.');
  // 7-Zip stops outright (rather than saying why) on an archive whose names are password-protected too.
  if (err) return new ArchiveError('corrupt', 'This CB7 couldn’t be unpacked: it may be password-protected or damaged.');
  return new ArchiveError('corrupt', `This CB7 couldn’t be unpacked${said ? `: ${said.split('\n').pop()}` : ''}.`);
}

/**
 * Unpack a CB7 and hand over the files `wanted` picks (all of them by
 * default; it sees every name in the archive too), with every name. The
 * archive is read straight from a Blob where the browser allows it (in a
 * worker), so it isn't copied into 7-Zip's memory.
 */
export async function extract7z(
  data: ArrayBuffer | Blob,
  wanted: (name: string, names: string[]) => boolean = () => true,
): Promise<{ names: string[]; files: Array<{ name: string; bytes: Uint8Array }> }> {
  const log: string[] = [];
  const sz = await sevenZip(log);
  let archive = '/archive.7z';
  const fs = sz.FS as Emscripten['FS'] & { filesystems: { WORKERFS?: unknown } };
  if ('FileReaderSync' in globalThis && fs.filesystems.WORKERFS) {
    fs.mkdir('/in');
    fs.mount(fs.filesystems.WORKERFS, { blobs: [{ name: 'archive.7z', data: data instanceof Blob ? data : blobFromBytes(new Uint8Array(data)) }] }, '/in');
    archive = '/in/archive.7z';
  } else {
    fs.writeFile(archive, new Uint8Array(data instanceof Blob ? await blobToBuffer(data) : data));
  }
  let code: number;
  try {
    // -p with a password that can't be right: never wait for one to be typed.
    code = sz.callMain(['x', archive, '-o/out', '-y', '-bso0', '-bsp0', '-bd', '-pLongbox-no-password']);
  } catch (err) {
    throw failure(log, err);
  }
  if (code > 1) throw failure(log);
  let names: string[];
  try {
    names = files(sz, '/out');
  } catch {
    throw failure(log);
  }
  const out: Array<{ name: string; bytes: Uint8Array }> = [];
  for (const name of names) {
    const path = `/out/${name}`;
    if (wanted(name, names)) out.push({ name, bytes: sz.FS.readFile(path) });
    sz.FS.unlink(path);
  }
  return { names, files: out };
}
