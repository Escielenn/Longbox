/**
 * What the Edit dialog saves: only the fields you changed, so corrections
 * made elsewhere (an issue moved to another series, a title set from the
 * issue card) stay as they are.
 */
import { splitList, type CreatorRole, type Creators } from './comicInfo';
import type { ComicOverride } from './types';

export const EDIT_ROLES: CreatorRole[] = ['writer', 'penciller', 'inker', 'colorist', 'letterer', 'coverArtist', 'editor'];

export interface EditForm {
  series: string;
  number: string;
  volumeYear: string;
  title: string;
  publisher: string;
  creators: Record<string, string>;
}

export type OverridePatch = Partial<Omit<ComicOverride, 'updatedAt'>>;

/** The corrections to save, given the form as it opened and as it is now. Empty when nothing changed. */
export function editPatch(initial: EditForm, form: EditForm): OverridePatch {
  const patch: OverridePatch = {};
  const changed = (k: 'series' | 'number' | 'volumeYear' | 'title' | 'publisher') => form[k].trim() !== initial[k].trim();
  if (changed('series')) {
    // Filed by name from now on: a new name moves the issue to that series, an empty one back to the file's.
    patch.series = form.series.trim() || undefined;
    patch.seriesKey = undefined;
  }
  if (changed('number')) patch.number = form.number.trim() || undefined;
  if (changed('volumeYear')) {
    const year = parseInt(form.volumeYear, 10);
    patch.volumeYear = Number.isFinite(year) && year > 1800 ? year : undefined;
  }
  if (changed('title')) patch.title = form.title.trim() || undefined;
  if (changed('publisher')) patch.publisher = form.publisher.trim() || undefined;
  if (EDIT_ROLES.some((r) => (form.creators[r] ?? '').trim() !== (initial.creators[r] ?? '').trim())) {
    const c: Creators = {};
    for (const r of EDIT_ROLES) {
      const list = splitList(form.creators[r] ?? '');
      if (list.length) c[r] = list;
    }
    patch.creators = c;
  }
  return patch;
}
