/** Page fingerprints: telling whether a replaced file still has a note's page in the same place. */
import { describe, expect, it } from 'vitest';
import { cleanFingerprint, dHash, findPage, fpDistance, SAME_PAGE_BITS, toGrey } from './pageFingerprint';

/** A 9 × 8 grey image from a seed, for pages that look different. */
function page(seed: number): number[] {
  const out: number[] = [];
  let x = seed * 7919 + 13;
  for (let i = 0; i < 72; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    out.push(x % 256);
  }
  return out;
}

describe('fingerprints', () => {
  it('hash 9 × 8 grey values to 16 hex characters', () => {
    const fp = dHash(page(1));
    expect(fp).toMatch(/^[0-9a-f]{16}$/);
    expect(cleanFingerprint(fp)).toBe(fp);
    expect(cleanFingerprint('xyz')).toBeNull();
    expect(dHash(Array.from({ length: 72 }, (_, i) => 72 - i))).toBe('ffffffffffffffff');
    expect(() => dHash([1, 2, 3])).toThrow();
  });

  it('come out close for the same page scanned a little differently, and far for another page', () => {
    const a = page(1);
    const rescan = a.map((v, i) => Math.min(255, v + 6 + (i % 3)));
    expect(fpDistance(dHash(a), dHash(rescan))).toBeLessThanOrEqual(SAME_PAGE_BITS);
    expect(fpDistance(dHash(a), dHash(page(2)))).toBeGreaterThan(SAME_PAGE_BITS);
    expect(fpDistance('0000000000000000', 'ffffffffffffffff')).toBe(64);
  });

  it('read grey from RGBA', () => {
    expect(toGrey([255, 255, 255, 255, 0, 0, 0, 255]).map(Math.round)).toEqual([255, 0]);
  });
});

describe('finding a note’s page in a replaced file', () => {
  const old = Array.from({ length: 12 }, (_, i) => dHash(page(i)));

  it('says the page is the same when it is still there', async () => {
    expect(await findPage(old[5], 5, 12, async (p) => old[p])).toEqual({ kind: 'same' });
  });

  it('finds the page one along when a page was put in before it, nearest first', async () => {
    const shifted = [old[0], dHash(page(99)), ...old.slice(1)];
    expect(await findPage(old[5], 5, 13, async (p) => shifted[p])).toEqual({ kind: 'moved', to: 6 });
  });

  it('says it is lost when nothing nearby looks like it, and copes with pages it cannot read', async () => {
    expect(await findPage(dHash(page(500)), 5, 12, async (p) => old[p])).toEqual({ kind: 'lost' });
    expect(await findPage(old[5], 5, 12, async () => null)).toEqual({ kind: 'lost' });
    // A page past the end of a shorter file.
    expect(await findPage(old[11], 11, 10, async (p) => old[p])).toEqual({ kind: 'lost' });
  });
});
