/**
 * Where a note is, in words, and notes exported as Markdown or JSON with a
 * citation for each issue or series they're about.
 */
import { notePage, noteRect, type AnnotationIndex, type AnnotationPlace } from './annotations';
import { CROP_DIR } from './annotationImages';
import { citeComic, citeMissingIssue, citePage, citeSeries, missingFields, mlaCitation, withPage, type CiteFields } from './cite';
import type { Comic, Library, Series } from './library';
import { naturalCompare } from './naturalSort';
import type { Annotation } from './types';

/** Comics by note key, for finding the issue an issue note is about. */
export function comicsByNoteKey(library: Library): Map<string, Comic> {
  const out = new Map<string, Comic>();
  for (const c of library.comics) out.set(c.noteKey, c);
  return out;
}

/** Note keys by Dropbox file id, so an issue note follows its file into another series. */
export function noteKeysByFile(library: Library): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of library.comics) out.set(c.id, c.noteKey);
  return out;
}

export interface PlaceInfo {
  kind: 'issue' | 'series';
  /** "Saga #54", or the series' name. */
  label: string;
  series: Series | null;
  comic: Comic | null;
  /** The issue part of the note key, for an issue you have no file for. */
  issueKey: string | null;
  cite: CiteFields | null;
}

/** The issue part of an issue note key. */
function issuePart(key: string): string {
  const i = key.indexOf('#');
  return i < 0 ? '' : key.slice(i + 1);
}

/** What a note is about, as the library now knows it (falling back to the label it was written with). */
export function describePlace(note: Annotation, place: AnnotationPlace, library: Library, byKey: Map<string, Comic>): PlaceInfo {
  const series = library.seriesByKey.get(place.seriesKey) ?? null;
  if (!place.issueKey) {
    return { kind: 'series', label: series?.name ?? note.label ?? 'A series no longer in your library', series, comic: null, issueKey: null, cite: series ? citeSeries(series) : null };
  }
  const comic = byKey.get(place.issueKey) ?? null;
  if (comic) return { kind: 'issue', label: comic.label, series, comic, issueKey: issuePart(place.issueKey), cite: citeComic(comic) };
  const ik = issuePart(place.issueKey);
  const number = ik.startsWith('@') ? null : ik;
  const label = series ? (number ? `${series.name} #${number}` : series.name) : (note.label ?? 'An issue no longer in your library');
  return { kind: 'issue', label: note.label ?? label, series, comic: null, issueKey: ik, cite: series && number ? citeMissingIssue(series, number) : null };
}

export interface ExportEntry {
  id: string;
  note: Annotation;
  place: PlaceInfo;
}

/** The entries for a set of note ids, in the order an export lists them: by series, the series' own notes first, then by issue, then oldest first. */
export function exportEntries(ids: Iterable<string>, index: AnnotationIndex, library: Library): ExportEntry[] {
  const byKey = comicsByNoteKey(library);
  const wanted = new Set(ids);
  const entries = index.all.filter((e) => wanted.has(e.id)).map((e) => ({ id: e.id, note: e.note, place: describePlace(e.note, e.place, library, byKey) }));
  const seriesName = (e: ExportEntry) => e.place.series?.name ?? e.place.label;
  const issueOrder = (e: ExportEntry): number => {
    if (e.place.kind === 'series') return -1e9;
    const n = e.place.comic?.numberValue ?? Number.parseFloat(e.place.issueKey ?? '');
    return Number.isFinite(n) ? n : 1e9;
  };
  return entries.sort(
    (a, b) =>
      naturalCompare(seriesName(a), seriesName(b)) ||
      (a.place.series?.key ?? '').localeCompare(b.place.series?.key ?? '') ||
      issueOrder(a) - issueOrder(b) ||
      naturalCompare(a.place.label, b.place.label) ||
      (notePage(a.note) ?? -1) - (notePage(b.note) ?? -1) ||
      a.note.createdAt - b.note.createdAt,
  );
}

/** Where on its issue a note is, for export: its page as the reader counts it and as a citation gives it, its box and the box's image. */
export function notePosition(e: ExportEntry): { filePage: number; printed: number | null; cite: string; rect: ReturnType<typeof noteRect>; image: string | null } | null {
  const page = notePage(e.note);
  if (page == null) return null;
  const c = citePage(page, e.place.comic?.pageOne);
  const rect = noteRect(e.note);
  return { filePage: page + 1, printed: c.printed, cite: c.text, rect, image: rect && e.note.crop ? `${CROP_DIR}/${e.id}.jpg` : null };
}

function longDate(at: number): string {
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** A heading's text with Markdown's own characters left alone. */
function plain(s: string): string {
  return s.replace(/([\\`*_[\]#<>])/g, '\\$1');
}

/** Notes as one Markdown file: grouped by series and issue, each issue under its MLA 9 citation. */
export function notesToMarkdown(entries: ExportEntry[], now = Date.now()): string {
  const lines: string[] = [];
  lines.push('---', 'title: "Notes from Longbox"', `exported: ${new Date(now).toISOString()}`, `notes: ${entries.length}`, 'citation_style: MLA 9', '---', '');
  lines.push('# Notes from Longbox', '', `Exported ${longDate(now)}. ${entries.length} ${entries.length === 1 ? 'note' : 'notes'}.`, '');
  let series: string | null = null;
  let place: string | null = null;
  for (const e of entries) {
    const sKey = e.place.series?.key ?? `label:${e.place.label}`;
    if (sKey !== series) {
      series = sKey;
      place = null;
      lines.push(`## ${plain(e.place.series?.name ?? e.place.label)}`, '');
    }
    const pKey = `${e.place.kind}:${e.place.comic?.noteKey ?? e.place.issueKey ?? ''}`;
    if (pKey !== place) {
      place = pKey;
      lines.push(`### ${e.place.kind === 'series' ? 'The series' : plain(e.place.label)}`, '');
      if (e.place.cite) {
        lines.push(`> ${mlaCitation(e.place.cite)}`, '');
        const missing = missingFields(e.place.cite);
        if (missing.length) lines.push(`*Citation incomplete: Longbox doesn't know the ${missing.join(', ')}.*`, '');
      }
    }
    const pos = notePosition(e);
    if (pos) {
      const where = `${pos.rect ? 'A part of the page, ' : ''}${pos.cite}${pos.printed != null ? ` (page ${pos.filePage} of the file)` : ''}`;
      lines.push(`**${plain(where)}**`, '');
      if (pos.image) lines.push(`*Image: Dropbox${pos.image}*`, '');
    }
    lines.push(e.note.text.trim() || '*(empty note)*', '');
    const meta = [`Written ${longDate(e.note.createdAt)}`];
    if (e.note.updatedAt - e.note.createdAt > 60_000) meta.push(`changed ${longDate(e.note.updatedAt)}`);
    if (e.note.tags?.length) meta.push(`tags: ${e.note.tags.map((t) => `#${t}`).join(' ')}`);
    if (e.note.conflictOf) meta.push('the other version of a note changed on two devices at once');
    lines.push(`<small>${meta.join(' · ')}</small>`, '', '---', '');
  }
  return `${lines.join('\n').replace(/\n---\n\n$/, '\n')}`;
}

export const NOTES_FORMAT = 'longbox-notes';

/** Notes as JSON: every field, with each one's citation worked out. */
export function notesToJson(entries: ExportEntry[], app: string, now = Date.now()): string {
  return JSON.stringify(
    {
      format: NOTES_FORMAT,
      version: 1,
      app,
      exportedAt: new Date(now).toISOString(),
      notes: entries.map((e) => ({
        id: e.id,
        about: e.place.kind,
        label: e.place.label,
        series: e.place.series?.name ?? null,
        issue: e.place.comic?.number ?? (e.place.issueKey && !e.place.issueKey.startsWith('@') ? e.place.issueKey : null),
        citation: e.place.cite ? { mla: mlaCitation(e.place.cite), ...e.place.cite } : null,
        comicVineIssueId: e.place.comic?.cvIssueId ?? null,
        file: e.place.comic?.file.path ?? null,
        text: e.note.text,
        tags: e.note.tags ?? [],
        createdAt: new Date(e.note.createdAt).toISOString(),
        updatedAt: new Date(e.note.updatedAt).toISOString(),
        anchor: e.note.anchor,
        ...(() => {
          const pos = notePosition(e);
          return pos
            ? { page: { file: pos.filePage, printed: pos.printed, cite: pos.cite }, region: pos.rect, image: pos.image, citationWithPage: e.place.cite ? withPage(mlaCitation(e.place.cite), pos.cite) : null }
            : {};
        })(),
        ...(e.note.conflictOf ? { otherVersionOf: e.note.conflictOf } : {}),
      })),
    },
    null,
    2,
  );
}
