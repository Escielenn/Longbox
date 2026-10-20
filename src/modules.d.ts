/** 7-Zip compiled to WebAssembly: an Emscripten module factory (see src/lib/archive/sevenZip.ts). */
declare module 'sevenzip-wasm' {
  const SevenZipWasm: (options?: Record<string, unknown>) => Promise<unknown>;
  export default SevenZipWasm;
}

/** PDF.js's minified legacy build: the same module as its readable one. */
declare module 'pdfjs-dist/legacy/build/pdf.min.mjs' {
  export * from 'pdfjs-dist/legacy/build/pdf.mjs';
}
