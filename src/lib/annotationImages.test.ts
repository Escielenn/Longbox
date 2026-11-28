/** The image of a note's box: its size and where it's kept. */
import { describe, expect, it } from 'vitest';
import { CROP_MAX_WIDTH, cropPath, cropSize } from './annotationImages';

describe('crops', () => {
  it('cuts the box out of the page at the page’s own size', () => {
    expect(cropSize(1000, 1500, { x: 0.1, y: 0.2, w: 0.5, h: 0.3 })).toEqual({ sx: 100, sy: 300, sw: 500, sh: 450, w: 500, h: 450 });
  });

  it('scales a wide box down to the widest kept', () => {
    const c = cropSize(4000, 6000, { x: 0, y: 0, w: 1, h: 0.5 });
    expect(c.w).toBe(CROP_MAX_WIDTH);
    expect(c.h).toBe(900);
    expect(c.sw).toBe(4000);
  });

  it('keeps each note’s image in the app folder by its id', () => {
    expect(cropPath('0a1b')).toBe('/Apps/Longbox/annotation-images/0a1b.jpg');
  });
});
