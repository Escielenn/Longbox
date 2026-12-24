/**
 * Comics of 2 GB and more. Chrome won't make a Blob from a buffer that big,
 * read one back in one go, or hand one to a worker, though a Blob itself may
 * be bigger. So a very big comic travels as a Blob, filled and read in pieces;
 * the rest travel as plain buffers.
 */
const PIECE = 256 * 1024 * 1024;

/** From this size a comic travels as a Blob: well under the limit, and kinder to memory. */
export const BIG_COMIC_BYTES = 1024 * 1024 * 1024;

/** A whole comic: its bytes, or a Blob when it's a very big one. */
export type ComicData = ArrayBuffer | Blob;

/** A copy kept on this device, ready to open. */
export async function comicDataFromBlob(blob: Blob, big = BIG_COMIC_BYTES): Promise<ComicData> {
  return blob.size >= big ? blob : blob.arrayBuffer();
}

/** The start of a comic, for telling its format. */
export async function headOf(data: ComicData, length: number): Promise<Uint8Array> {
  return data instanceof Blob ? new Uint8Array(await data.slice(0, length).arrayBuffer()) : new Uint8Array(data, 0, Math.min(length, data.byteLength));
}

export function blobFromBytes(bytes: Uint8Array, piece = PIECE): Blob {
  const parts: BlobPart[] = [];
  for (let at = 0; at < bytes.byteLength; at += piece) parts.push(bytes.subarray(at, at + piece) as BlobPart);
  return new Blob(parts);
}

export async function blobToBuffer(blob: Blob, piece = PIECE): Promise<ArrayBuffer> {
  if (blob.size <= piece) return blob.arrayBuffer();
  const out = new Uint8Array(blob.size);
  for (let at = 0; at < blob.size; at += piece) out.set(new Uint8Array(await blob.slice(at, at + piece).arrayBuffer()), at);
  return out.buffer;
}
