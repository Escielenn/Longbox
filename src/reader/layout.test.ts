import { describe, expect, it } from 'vitest';
import { computeViews, viewIndexOf } from './layout';

const P = { width: 900, height: 1350 };
const W = { width: 1800, height: 1350 };

describe('computeViews', () => {
  it('shows one page at a time in single mode', () => {
    expect(computeViews(3, [P, P, P], false)).toEqual([[0], [1], [2]]);
  });

  it('keeps the cover alone and pairs facing pages', () => {
    expect(computeViews(6, [P, P, P, P, P, P], true)).toEqual([[0], [1, 2], [3, 4], [5]]);
  });

  it('gives spreads a view of their own without breaking the pairing after them', () => {
    expect(computeViews(7, [P, P, W, P, P, P, P], true)).toEqual([[0], [1], [2], [3, 4], [5, 6]]);
  });

  it('treats pages of unknown size as single pages', () => {
    expect(computeViews(4, [null, null, null, null], true)).toEqual([[0], [1, 2], [3]]);
  });

  it('finds the view holding a page', () => {
    const views = computeViews(6, [P, P, P, P, P, P], true);
    expect(viewIndexOf(views, 4)).toBe(2);
    expect(viewIndexOf(views, 99)).toBe(0);
  });
});
