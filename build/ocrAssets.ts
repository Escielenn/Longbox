import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

/**
 * Reading balloons (src/lib/ocr.ts) runs Tesseract in a worker. It fetches
 * its worker script, its engine (one of three builds, by what the browser
 * supports) and the English data by their own names from folders it's given,
 * and the app's security policy only lets it fetch from Longbox itself.
 */
const require = createRequire(import.meta.url);
const pkgDir = (name: string) => dirname(require.resolve(`${name}/package.json`));
const version = (dir: string) => (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version: string }).version;

const tesseract = pkgDir('tesseract.js');
const core = pkgDir('tesseract.js-core');
const eng = pkgDir('@tesseract.js-data/eng');

/** File name served → file on disk. */
const FILES: Record<string, string> = {
  'worker.min.js': join(tesseract, 'dist', 'worker.min.js'),
  'tesseract-core-lstm.wasm.js': join(core, 'tesseract-core-lstm.wasm.js'),
  'tesseract-core-simd-lstm.wasm.js': join(core, 'tesseract-core-simd-lstm.wasm.js'),
  'tesseract-core-relaxedsimd-lstm.wasm.js': join(core, 'tesseract-core-relaxedsimd-lstm.wasm.js'),
  'eng.traineddata.gz': join(eng, '4.0.0_best_int', 'eng.traineddata.gz'),
};

/** Where they're served: versioned, so the long cache on /assets can't hand out an old copy. */
export const OCR_DIR = `assets/ocr-${version(tesseract)}-${version(core)}-${version(eng)}`;

const TYPES: Record<string, string> = { js: 'text/javascript', gz: 'application/gzip' };

/** Copies those files into the build (and serves them in development) under OCR_DIR. */
export function ocrAssets(): Plugin {
  return {
    name: 'longbox:ocr-assets',
    configureServer(server) {
      server.middlewares.use(`/${OCR_DIR}`, (req, res, next) => {
        const name = (req.url ?? '').replace(/^\//, '').split('?')[0];
        const file = FILES[name];
        if (!file) return next();
        res.setHeader('Content-Type', TYPES[name.split('.').pop() ?? ''] ?? 'application/octet-stream');
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [name, file] of Object.entries(FILES)) this.emitFile({ type: 'asset', fileName: `${OCR_DIR}/${name}`, source: readFileSync(file) });
    },
  };
}
