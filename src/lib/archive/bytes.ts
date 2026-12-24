/** Random-access bytes, either already in memory or fetched on demand with HTTP ranges. */
export interface ByteSource {
  readonly size: number;
  /** `exact`: fetch just this much, even when a bigger read would usually be worth it. */
  read(offset: number, length: number, exact?: boolean): Promise<Uint8Array>;
}

export class BufferSource implements ByteSource {
  readonly size: number;
  constructor(private readonly data: Uint8Array) {
    this.size = data.byteLength;
  }
  async read(offset: number, length: number): Promise<Uint8Array> {
    return this.data.subarray(offset, Math.min(this.size, offset + length));
  }
}

/** Reads parts of a Blob as they're asked for, so a very big comic never has to be in memory whole. */
export class BlobSource implements ByteSource {
  readonly size: number;
  constructor(private readonly blob: Blob) {
    this.size = blob.size;
  }
  async read(offset: number, length: number): Promise<Uint8Array> {
    return new Uint8Array(await this.blob.slice(offset, offset + length).arrayBuffer());
  }
}

export function sourceOf(data: ArrayBuffer | Blob): ByteSource {
  return data instanceof Blob ? new BlobSource(data) : new BufferSource(new Uint8Array(data));
}

export type RangeFetcher = (start: number, endExclusive: number) => Promise<Uint8Array>;

/**
 * Reads byte ranges from a remote file, remembering what it already fetched so
 * neighbouring reads (a ZIP local header right after its directory entry, say)
 * don't cost another request.
 */
export class RangedSource implements ByteSource {
  private spans: Array<{ start: number; data: Uint8Array }> = [];
  requests = 0;
  bytesFetched = 0;

  constructor(
    readonly size: number,
    private readonly fetchRange: RangeFetcher,
    private readonly minChunk = 64 * 1024,
  ) {}

  async read(offset: number, length: number, exact = false): Promise<Uint8Array> {
    const end = Math.min(this.size, offset + length);
    if (offset >= end) return new Uint8Array(0);
    for (const s of this.spans) {
      if (offset >= s.start && end <= s.start + s.data.byteLength) {
        return s.data.subarray(offset - s.start, end - s.start);
      }
    }
    const fetchEnd = exact ? end : Math.min(this.size, Math.max(end, offset + this.minChunk));
    const data = await this.fetchRange(offset, fetchEnd);
    this.requests++;
    this.bytesFetched += data.byteLength;
    this.spans.push({ start: offset, data });
    if (this.spans.length > 8) this.spans.shift();
    return data.subarray(0, end - offset);
  }

  /** Seed the cache with bytes fetched elsewhere (for example the tail of the file). */
  prime(start: number, data: Uint8Array): void {
    this.spans.push({ start, data });
  }
}

export function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
