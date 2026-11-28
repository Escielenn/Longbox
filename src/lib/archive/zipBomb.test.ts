/** A CBZ entry that unpacks to far more than it says (a zip bomb) is stopped, not unpacked. */
import { deflateSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { decompressZipData, inflateCapped, MAX_ENTRY_BYTES } from './zip';

const entry = (size: number) => ({ method: 8, size, name: 'page.jpg', flags: 0 });

describe('zip bombs', () => {
  it('unpacks an honest entry as before', () => {
    const data = new Uint8Array(5000).fill(7);
    expect(decompressZipData(entry(5000), deflateSync(data))).toEqual(data);
    // A size of 0 (some tools write that) still works, counted as it goes.
    expect(decompressZipData(entry(0), deflateSync(data))).toEqual(data);
  });

  it('refuses an entry that claims to be huge', () => {
    expect(() => decompressZipData(entry(MAX_ENTRY_BYTES + 1), new Uint8Array(10))).toThrow(/too big/);
  });

  it('stops unpacking once the output passes the cap, whatever size the entry claimed', () => {
    const bomb = deflateSync(new Uint8Array(4 * 1024 * 1024)); // a few KB that expand to 4 MB
    expect(() => inflateCapped(bomb, 1024 * 1024, 'bomb.jpg')).toThrow(/too big/);
    // Claiming a small size doesn't help: the fallback still counts.
    expect(() => decompressZipData(entry(10), bomb)).not.toThrow();
  });
});
