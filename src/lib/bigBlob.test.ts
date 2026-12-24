import { afterEach, describe, expect, it, vi } from 'vitest';
import { blobFromBytes, blobToBuffer } from './bigBlob';

const RealBlob = Blob;
const LIMIT = 10;

/** A browser that, like Chrome over 2 GB, won't take or give more than LIMIT bytes in one go. */
class LimitedBlob extends RealBlob {
  constructor(parts: BlobPart[] = [], opts?: BlobPropertyBag) {
    for (const p of parts) if (!(p instanceof RealBlob) && (p as ArrayBuffer).byteLength > LIMIT) throw new RangeError('The ArrayBuffer/ArrayBufferView size exceeds the supported range.');
    super(parts, opts);
  }
  override async arrayBuffer() {
    if (this.size > LIMIT) throw new DOMException('The requested file could not be read', 'NotReadableError');
    return super.arrayBuffer();
  }
}

describe('files over the browser’s 2 GB limit', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('goes into a Blob and back out in pieces, with every byte in its place', async () => {
    vi.stubGlobal('Blob', LimitedBlob);
    const bytes = Uint8Array.from({ length: 37 }, (_, i) => i);
    expect(() => new Blob([bytes])).toThrow(/supported range/);
    const blob = blobFromBytes(bytes, LIMIT);
    expect(blob.size).toBe(37);
    await expect(blob.arrayBuffer()).rejects.toThrow();
    expect([...new Uint8Array(await blobToBuffer(blob, LIMIT))]).toEqual([...bytes]);
  });

  it('keeps to the part of a buffer it was given', async () => {
    const whole = Uint8Array.from({ length: 30 }, (_, i) => i);
    const back = await blobToBuffer(blobFromBytes(whole.subarray(5, 28), LIMIT), LIMIT);
    expect([...new Uint8Array(back)]).toEqual([...whole.subarray(5, 28)]);
  });

  it('copes with an empty file', async () => {
    expect((await blobToBuffer(blobFromBytes(new Uint8Array(0)))).byteLength).toBe(0);
  });
});
