/**
 * "Save details into the file": write Longbox's corrections (and what came
 * from ComicVine) into a CBZ's ComicInfo.xml in Dropbox, so other comic apps
 * see them too. Only CBZ files can be written; the pages are copied as they
 * are (see archive/zipWrite).
 */
import { withComicInfo } from '../lib/archive/zipWrite';
import { isComicInfoName, parseComicInfo } from '../lib/comicInfo';
import { notesOf, tagsToWrite, writeComicInfo, type TagValues } from '../lib/comicInfoWrite';
import { dropbox, DropboxError } from '../lib/dropbox/api';
import { readZipDirectory, readZipEntry } from '../lib/archive/zip';
import { BufferSource } from '../lib/archive/bytes';
import { decodeXmlBytes } from '../lib/archive/peek';
import { detectFormat } from '../lib/archive/detect';
import { getCoverBlob, putCoverBlob } from '../lib/storage';
import { plural } from '../lib/format';
import type { Comic } from '../lib/library';
import { useStore } from '../store/store';
import { toast } from './Toast';

/** Files Longbox can write tags into: CBZ (and plain ZIP). */
export function canSaveToFile(comic: Comic): boolean {
  return /\.(cbz|zip)$/i.test(comic.file.name);
}

/** The volume year a comic's series goes by, for ComicInfo's Volume. */
function volumeYear(comic: Comic): number | null {
  const s = useStore.getState().library.seriesByKey.get(comic.seriesKey);
  return s?.volumeLabel && /^\d{4}$/.test(s.volumeLabel) ? parseInt(s.volumeLabel, 10) : null;
}

/** What saving would write into these comics' files, before downloading any (Notes are worked out from the file itself). */
export function pendingTags(comics: Comic[]): Array<{ comic: Comic; tags: TagValues }> {
  return comics.filter(canSaveToFile).map((comic) => ({ comic, tags: tagsToWrite(comic, { volumeYear: volumeYear(comic) }) })).filter((x) => Object.keys(x.tags).length);
}

export type SaveResult = 'saved' | 'unchanged';

/** Write one comic's details into its file in Dropbox. */
export async function saveDetailsToFile(comic: Comic): Promise<SaveResult> {
  const { bytes, meta } = await dropbox.download(comic.file.path, { expectedSize: comic.file.size });
  if (detectFormat(bytes.subarray(0, 1024)) !== 'zip') throw new Error(`${comic.label} isn’t a ZIP inside, so Longbox can’t write into it.`);
  const entries = await readZipDirectory(new BufferSource(bytes));
  const ciEntry = entries.filter((e) => isComicInfoName(e.name)).sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
  const existing = ciEntry ? decodeXmlBytes(await readZipEntry(new BufferSource(bytes), ciEntry)) : null;
  const tags = tagsToWrite(comic, { volumeYear: volumeYear(comic), notes: notesOf(existing) });
  if (!Object.keys(tags).length) return 'unchanged';
  const xml = writeComicInfo(existing, tags);
  const updated = withComicInfo(bytes, xml);

  // Check the result reads back before it replaces anything.
  const check = await readZipDirectory(new BufferSource(updated));
  const expected = entries.filter((e) => !isComicInfoName(e.name)).length + 1;
  const written = check.find((e) => e.name === 'ComicInfo.xml');
  if (check.length !== expected || !written || !parseComicInfo(decodeXmlBytes(await readZipEntry(new BufferSource(updated), written)))) {
    throw new Error(`Writing into ${comic.label} didn’t check out, so the file was left as it was.`);
  }

  let saved;
  try {
    // Only over the version just read: a file changed meanwhile isn't overwritten.
    saved = await dropbox.uploadFile(comic.file.path, updated, meta?.rev ? { rev: meta.rev } : 'overwrite');
  } catch (err) {
    if (err instanceof DropboxError && err.isConflict) throw new Error(`${comic.label} changed in Dropbox while Longbox was writing into it. Try again.`);
    throw err;
  }

  const store = useStore.getState();
  // Keep the issue filed where it is, whatever its new tags would say on their own.
  const fresh = store.library.byId.get(comic.id) ?? comic;
  if (!store.state.comicOverrides[comic.id]?.seriesKey) store.patchComicOverrides([comic.id], { seriesKey: fresh.seriesKey, series: fresh.seriesName });
  // What Longbox knew about the old file carries over to the new one, cover and all.
  const newHash = saved.content_hash;
  if (newHash && newHash !== comic.file.hash) {
    const cover = await getCoverBlob(comic.file.hash);
    if (cover) await putCoverBlob(newHash, cover);
    await store.rescan();
    const old = useStore.getState().meta.comics[comic.file.hash];
    if (old) useStore.getState().recordMeta(newHash, { ...old, info: parseComicInfo(xml), scannedAt: Date.now() });
  }
  return 'saved';
}

/** Save several comics' details into their files, one at a time, saying how it went. */
export async function saveDetailsWithToasts(comics: Comic[]): Promise<void> {
  const writable = comics.filter(canSaveToFile);
  if (!writable.length) {
    toast('Only CBZ files can take new details. CBR, CB7, CBT and PDF files stay as they are.', 'error');
    return;
  }
  if (!pendingTags(writable).length) {
    toast(writable.length === 1 ? 'The file already has these details' : 'The files already have these details');
    return;
  }
  let saved = 0;
  let unchanged = 0;
  const failed: string[] = [];
  for (const [i, comic] of writable.entries()) {
    if (writable.length > 1) toast(`Saving details into ${comic.label} (${i + 1} of ${writable.length})`);
    try {
      if ((await saveDetailsToFile(comic)) === 'saved') saved++;
      else unchanged++;
    } catch (err) {
      failed.push(`${comic.label}: ${(err as Error).message}`);
    }
  }
  const skipped = comics.length - writable.length;
  const parts = [
    saved ? `Saved details into ${plural(saved, 'file')}` : 'No files needed new details',
    unchanged && saved ? `${unchanged} already had them` : '',
    skipped ? `${plural(skipped, 'file')} that aren’t CBZ left as they are` : '',
  ].filter(Boolean);
  if (failed.length) toast(`${parts.join('; ')}. ${failed.length} couldn’t be saved: ${failed[0]}`, 'error');
  else toast(`${parts.join('; ')}.`);
}
