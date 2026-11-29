/**
 * A tiny fingerprint of a page image, kept with each note on a page, so that
 * when a comic's file is replaced by another scan Longbox can tell whether
 * the note's page is still in the same place (and find it nearby if not).
 *
 * It's a difference hash: the page shrunk to 9 by 8 grey squares, one bit for
 * each pair of neighbours (is the left one brighter?). Two scans of the same
 * page come out a few bits apart; different pages, around half the bits.
 */

/** The fingerprint's length in bits. */
export const FP_BITS = 64;
/** At most this many bits apart counts as the same page. */
export const SAME_PAGE_BITS = 10;
/** How far either side of its old place a moved page is looked for. */
export const SEARCH_PAGES = 6;

/** The hash of 72 grey values (9 across, 8 down, row by row), as 16 hex characters. */
export function dHash(grey: ArrayLike<number>): string {
  if (grey.length !== 72) throw new Error('dHash wants 9 × 8 values');
  let out = '';
  for (let row = 0; row < 8; row++) {
    let byte = 0;
    for (let col = 0; col < 8; col++) {
      const i = row * 9 + col;
      byte = (byte << 1) | (grey[i] > grey[i + 1] ? 1 : 0);
    }
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

/** A well-formed fingerprint, or null. */
export function cleanFingerprint(x: unknown): string | null {
  return typeof x === 'string' && /^[0-9a-f]{16}$/.test(x) ? x : null;
}

/** How many bits two fingerprints differ by. */
export function fpDistance(a: string, b: string): number {
  let d = 0;
  for (let i = 0; i < 16; i += 2) {
    let x = parseInt(a.slice(i, i + 2), 16) ^ parseInt(b.slice(i, i + 2), 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

/** Grey values from RGBA pixels. */
export function toGrey(rgba: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i < rgba.length; i += 4) out.push(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
  return out;
}

/** The fingerprint of a page image (a blob: URL from the reader). */
export async function pageFingerprint(src: string): Promise<string> {
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 9;
  canvas.height = 8;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No canvas');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, 9, 8);
  return dHash(toGrey(ctx.getImageData(0, 0, 9, 8).data));
}

export type PageCheck =
  /** The page is where it was. */
  | { kind: 'same' }
  /** The page seems to be here now. */
  | { kind: 'moved'; to: number }
  /** No page nearby looks like it. */
  | { kind: 'lost' };

/**
 * Where a note's page is in the new file, from its fingerprint and the
 * fingerprints of the new file's pages (`fpAt`, null for a page it couldn't
 * read). Looks at the old place first, then nearby, nearest first.
 */
export async function findPage(fp: string, page: number, pageCount: number, fpAt: (page: number) => Promise<string | null>): Promise<PageCheck> {
  if (page < pageCount) {
    const here = await fpAt(page);
    if (here && fpDistance(here, fp) <= SAME_PAGE_BITS) return { kind: 'same' };
  }
  let best: { page: number; d: number } | null = null;
  for (let step = 1; step <= SEARCH_PAGES; step++) {
    for (const p of [page - step, page + step]) {
      if (p < 0 || p >= pageCount) continue;
      const f = await fpAt(p);
      if (!f) continue;
      const d = fpDistance(f, fp);
      if (d <= SAME_PAGE_BITS && (!best || d < best.d)) best = { page: p, d };
    }
    // The nearest good match wins; a closer one can't be found further out.
    if (best) return { kind: 'moved', to: best.page };
  }
  return { kind: 'lost' };
}
