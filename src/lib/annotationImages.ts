/**
 * The image of the box a note is about (a panel, a balloon): cut from the
 * page when the note is saved, kept on this device, and sent to Dropbox at
 * /Apps/Longbox/annotation-images/<note id>.jpg, so the notes page and export
 * can show it later on any device, without the comic downloaded.
 */
import { dropbox } from './dropbox/api';
import { clearNoteCrops, getNoteCrop, kvGet, kvSet, putNoteCrop } from './storage';
import type { NoteRect } from './types';

export const CROP_DIR = '/Apps/Longbox/annotation-images';
/** The widest a crop is kept, in pixels. */
export const CROP_MAX_WIDTH = 1200;
/** Crops not yet in Dropbox, by note id (kept on the device so a crop made offline still goes up). */
export const PENDING_CROPS_KEY = 'pendingCrops';

export function cropPath(id: string): string {
  return `${CROP_DIR}/${id}.jpg`;
}

/** The size, in pixels, a crop of this box of a page this size is made at. */
export function cropSize(pageW: number, pageH: number, rect: NoteRect, maxW = CROP_MAX_WIDTH): { sx: number; sy: number; sw: number; sh: number; w: number; h: number } {
  const sx = Math.round(rect.x * pageW);
  const sy = Math.round(rect.y * pageH);
  const sw = Math.max(1, Math.round(rect.w * pageW));
  const sh = Math.max(1, Math.round(rect.h * pageH));
  const scale = Math.min(1, maxW / sw);
  return { sx, sy, sw, sh, w: Math.max(1, Math.round(sw * scale)), h: Math.max(1, Math.round(sh * scale)) };
}

/** Cut the box out of a page image (a blob: URL from the reader) as a JPEG. */
export async function makeCrop(src: string, rect: NoteRect): Promise<Blob> {
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  await img.decode();
  const { sx, sy, sw, sh, w, h } = cropSize(img.naturalWidth, img.naturalHeight, rect);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not make the image'))), 'image/jpeg', 0.86));
}

const urls = new Map<string, string>();

function remember(id: string, at: number, blob: Blob): string {
  const key = `${id}@${at}`;
  let url = urls.get(key);
  if (!url) {
    url = URL.createObjectURL(blob);
    urls.set(key, url);
  }
  return url;
}

/** Keep a new crop on this device and send it to Dropbox (now, or when next online). */
export async function saveCrop(id: string, at: number, blob: Blob): Promise<string> {
  await putNoteCrop(id, { at, blob });
  const pending = new Set((await kvGet<string[]>(PENDING_CROPS_KEY)) ?? []);
  pending.add(id);
  await kvSet(PENDING_CROPS_KEY, [...pending]);
  void flushCrops();
  return remember(id, at, blob);
}

let flushing: Promise<void> | null = null;

/** Send any crops made on this device that aren't in Dropbox yet. */
export function flushCrops(): Promise<void> {
  if (flushing) return flushing;
  if (!dropbox.signedIn) return Promise.resolve();
  flushing = (async () => {
    try {
      const pending = (await kvGet<string[]>(PENDING_CROPS_KEY)) ?? [];
      const left: string[] = [];
      for (const id of pending) {
        const crop = await getNoteCrop(id);
        if (!crop) continue;
        try {
          await dropbox.upload(cropPath(id), crop.blob, 'overwrite');
        } catch {
          left.push(id);
        }
      }
      // A crop made while these went up stays on the list.
      const now = (await kvGet<string[]>(PENDING_CROPS_KEY)) ?? [];
      await kvSet(PENDING_CROPS_KEY, [...new Set([...left, ...now.filter((id) => !pending.includes(id))])]);
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

const loading = new Map<string, Promise<{ at: number; blob: Blob } | null>>();

/** A note's crop: from this device, or else from Dropbox (kept here once fetched). Null when there's none to be had. */
function cropBlob(id: string, at: number): Promise<{ at: number; blob: Blob } | null> {
  const key = `${id}@${at}`;
  let p = loading.get(key);
  if (!p) {
    p = (async () => {
      const local = await getNoteCrop(id);
      if (local && local.at >= at) return local;
      if (!dropbox.signedIn) return local ?? null;
      try {
        const { bytes } = await dropbox.download(cropPath(id));
        const blob = new Blob([bytes as BlobPart], { type: 'image/jpeg' });
        await putNoteCrop(id, { at, blob });
        return { at, blob };
      } catch {
        return local ?? null;
      }
    })().finally(() => loading.delete(key));
    loading.set(key, p);
  }
  return p;
}

/** A note's crop as a URL to show: from this device, or else from Dropbox. Null when there's none to be had. */
export async function cropUrl(id: string, at: number): Promise<string | null> {
  const known = urls.get(`${id}@${at}`);
  if (known) return known;
  const crop = await cropBlob(id, at);
  return crop ? remember(id, crop.at, crop.blob) : null;
}

/** Forget every crop kept on this device (signing out). */
export async function forgetCrops(): Promise<void> {
  for (const url of urls.values()) URL.revokeObjectURL(url);
  urls.clear();
  await clearNoteCrops();
}

/** A note's crop as bytes, for export (read from storage: the app's security policy keeps fetch() off blob: URLs). Null when there's none to be had. */
export async function cropBytes(id: string, at: number): Promise<Uint8Array | null> {
  const crop = await cropBlob(id, at);
  return crop ? new Uint8Array(await crop.blob.arrayBuffer()) : null;
}
