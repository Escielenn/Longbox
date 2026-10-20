/** Cover thumbnails: made in the archive worker, or on the page where a worker can't draw. */
import { backgroundArchive } from '../archive/client';

export const THUMB_WIDTH = 360;

export async function makeThumbnail(bytes: Uint8Array, mime: string): Promise<Blob> {
  try {
    return (await backgroundArchive.thumb(bytes, mime, THUMB_WIDTH)).blob;
  } catch (err) {
    if ((err as Error).message !== 'no-offscreen') throw err;
    return thumbnailOnMainThread(bytes, mime);
  }
}

export async function thumbnailOnMainThread(bytes: Uint8Array, mime: string): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const wrap = img.naturalWidth > img.naturalHeight * 1.15;
    const sx = wrap ? Math.floor(img.naturalWidth / 2) : 0;
    const sw = img.naturalWidth - sx;
    const scale = Math.min(1, THUMB_WIDTH / sw);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(sw * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const g = canvas.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, sx, 0, sw, img.naturalHeight, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Thumbnail failed'))), 'image/jpeg', 0.82));
  } finally {
    URL.revokeObjectURL(url);
  }
}

// --- Shared cover cache in Dropbox ------------------------------------------
