/**
 * Exporting a set of notes in one format: a file saved, or the PDF notebook
 * laid out to print. Used by the Notes page (the notes shown) and by a
 * character's, creator's or storyline's page (its notes, as one chapter).
 */
import { citedWorks, notesToJson, notesToMarkdown, type ExportEntry } from '../lib/annotationExport';
import { cropBytes } from '../lib/annotationImages';
import { toBibtex, toCslJson, toRis } from '../lib/bibliography';
import type { CitationStyle } from '../lib/cite';
import { plural } from '../lib/format';
import { notesZip } from '../lib/notesZip';
import { dayStamp, saveBlob } from '../lib/saveFile';
import { APP_VERSION } from '../lib/version';
import { printNotebook } from './PrintNotebook';
import { toast } from './Toast';

export type ExportFormat = 'zip' | 'pdf' | 'md' | 'json' | 'bibtex' | 'biblatex' | 'csl' | 'ris';

/** "notes-on-hazel" from "Notes on Hazel", for a file name. */
function slug(s: string): string {
  return (
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'notes'
  );
}

/** Export these notes. With a title, they're one chapter: the heading and the file name say what it's on. */
export async function exportNotes(list: ExportEntry[], format: ExportFormat, style: CitationStyle, title?: string): Promise<void> {
  const base = title ? `longbox-${slug(title)}-${dayStamp()}` : `longbox-notes-${dayStamp()}`;
  const works = citedWorks(list);
  const text = (body: string, type: string, ext: string) => saveBlob(new Blob([body], { type }), `${base}.${ext}`);
  try {
    switch (format) {
      case 'zip': {
        const { zip, missingImages } = await notesZip(list, { style, app: APP_VERSION, getImage: cropBytes, title });
        saveBlob(new Blob([zip as BlobPart], { type: 'application/zip' }), `${base}.zip`);
        toast(missingImages ? `Exported ${plural(list.length, 'note')}. ${plural(missingImages, 'image')} couldn’t be fetched; connect to the internet and export again to include them.` : `Exported ${plural(list.length, 'note')}`);
        return;
      }
      case 'pdf':
        await printNotebook(list, style, title);
        return;
      case 'md':
        text(notesToMarkdown(list, { style, title }), 'text/markdown', 'md');
        break;
      case 'json':
        text(notesToJson(list, APP_VERSION), 'application/json', 'json');
        break;
      case 'bibtex':
      case 'biblatex':
        text(toBibtex(works, format), 'application/x-bibtex', format === 'biblatex' ? 'biblatex.bib' : 'bib');
        break;
      case 'csl':
        text(toCslJson(works), 'application/vnd.citationstyles.csl+json', 'csl.json');
        break;
      case 'ris':
        text(toRis(works), 'application/x-research-info-systems', 'ris');
        break;
    }
    toast(format === 'md' || format === 'json' ? `Exported ${plural(list.length, 'note')}` : `Exported ${plural(works.length, 'citation')}`);
  } catch {
    toast('The export didn’t work. Try again.', 'error');
  }
}
