/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** Longbox's version, from package.json (set in vite.config.ts). */
declare const __APP_VERSION__: string;
/** Where PDF.js finds its WebAssembly image decoders (see build/pdfjsAssets.ts). */
declare const __PDFJS_WASM__: string;
/** Where the balloon reader's files are served (build/ocrAssets.ts). */
declare const __OCR_DIR__: string;
