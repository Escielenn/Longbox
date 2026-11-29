/**
 * The full notes export: one ZIP with the notes as Markdown, the images of
 * the boxes they're about in an images folder (linked from the text), and the
 * cited issues as BibTeX, biblatex, CSL-JSON and RIS.
 */
import { zipSync, strToU8, type Zippable } from 'fflate';
import { citedWorks, notesToJson, notesToMarkdown, notePosition, type ExportEntry } from './annotationExport';
import { toBibtex, toCslJson, toRis } from './bibliography';
import type { CitationStyle } from './cite';

export interface ZipResult {
  zip: Uint8Array;
  /** Boxes whose image couldn't be had (not on this device, and Dropbox out of reach). */
  missingImages: number;
}

/**
 * Build the ZIP. `getImage` fetches one note's crop (cropBytes in the app);
 * images are stored as they are (JPEGs don't shrink), the text compressed.
 */
export async function notesZip(
  entries: ExportEntry[],
  opts: { style: CitationStyle; app: string; getImage: (id: string, at: number) => Promise<Uint8Array | null>; now?: number; title?: string },
): Promise<ZipResult> {
  const files: Zippable = {};
  const have = new Set<string>();
  let missingImages = 0;
  for (const e of entries) {
    const pos = notePosition(e);
    if (!pos?.image || !e.note.crop) continue;
    const bytes = await opts.getImage(e.id, e.note.crop);
    if (bytes) {
      files[`images/${e.id}.jpg`] = [bytes, { level: 0 }];
      have.add(e.id);
    } else missingImages++;
  }
  const works = citedWorks(entries);
  files['notes.md'] = strToU8(notesToMarkdown(entries, { style: opts.style, images: { kind: 'folder', have }, now: opts.now, title: opts.title }));
  files['notes.json'] = strToU8(notesToJson(entries, opts.app, opts.now));
  if (works.length) {
    files['references/bibtex.bib'] = strToU8(toBibtex(works, 'bibtex'));
    files['references/biblatex.bib'] = strToU8(toBibtex(works, 'biblatex'));
    files['references/csl.json'] = strToU8(toCslJson(works));
    files['references/references.ris'] = strToU8(toRis(works));
  }
  return { zip: zipSync(files, { level: 6, mtime: opts.now ? new Date(opts.now) : undefined }), missingImages };
}
