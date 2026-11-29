/**
 * Where a note is, in words, and notes exported as Markdown or JSON with a
 * citation for each issue or series they're about.
 */
import { notePage, noteQuote, noteRect, noteSubjects, type AnnotationIndex, type AnnotationPlace, runWords } from './annotations';
import { CROP_DIR } from './annotationImages';
import type { CitedWork } from './bibliography';
import { citation, citeComic, citeMissingIssue, citePage, citeSeries, missingFields, mlaCitation, pageInStyle, STYLE_NAMES, withPage, type CitationStyle, type CiteFields } from './cite';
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
  kind: 'issue' | 'series' | 'character' | 'run';
  /** "Saga #54", "Saga #1–#6", or the series' name. */
  label: string;
  series: Series | null;
  comic: Comic | null;
  /** The issue part of the note key, for an issue you have no file for. */
  issueKey: string | null;
  cite: CiteFields | null;
  /** The character, for a note on a character. */
  characterKey?: string;
  /** The issue keys, for a note on a run of issues. */
  run?: string[];
}

/** "#1", or the label of an issue key that isn't a number. */
export function issueKeyWords(key: string): string {
  return key.startsWith('@') ? key.slice(1) : `#${key}`;
}

/** The issue part of an issue note key. */
function issuePart(key: string): string {
  const i = key.indexOf('#');
  return i < 0 ? '' : key.slice(i + 1);
}

/** What a note is about, as the library now knows it (falling back to the label it was written with). */
export function describePlace(note: Annotation, place: AnnotationPlace, library: Library, byKey: Map<string, Comic>): PlaceInfo {
  if (place.characterKey) {
    const ch = library.charactersByKey.get(place.characterKey);
    return { kind: 'character', label: ch?.name ?? note.label ?? place.characterKey, series: null, comic: null, issueKey: null, cite: null, characterKey: place.characterKey };
  }
  const series = library.seriesByKey.get(place.seriesKey) ?? null;
  if (place.run) {
    const name = series?.name ?? note.label?.replace(/ #.*$/, '') ?? 'A series no longer in your library';
    return { kind: 'run', label: `${name} ${runWords(place.run.map(issueKeyWords))}`, series, comic: null, issueKey: null, cite: series ? citeSeries(series) : null, run: place.run };
  }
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
    if (e.place.kind === 'run') return -1e8 + (Number.parseFloat(e.place.run?.[0] ?? '') || 0);
    if (e.place.kind !== 'issue') return -1e9;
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

/** The place key a note's issue or series goes under in an export. */
export function placeKey(e: ExportEntry): string {
  if (e.place.kind === 'character') return `character:${e.place.characterKey}`;
  if (e.place.kind === 'run') return `run:${e.place.series?.key ?? e.place.label}:${(e.place.run ?? []).join(',')}`;
  return e.place.kind === 'series' ? `series:${e.place.series?.key ?? e.place.label}` : `issue:${e.place.comic?.noteKey ?? `${e.place.series?.key ?? ''}#${e.place.issueKey ?? e.place.label}`}`;
}

/** Each issue or series the notes cite, once, in the export's order. */
export function citedWorks(entries: ExportEntry[]): CitedWork[] {
  const seen = new Set<string>();
  const out: CitedWork[] = [];
  for (const e of entries) {
    if (!e.place.cite) continue;
    const k = placeKey(e);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ place: k, cite: e.place.cite });
  }
  return out;
}

/** An issue or series the export cites without a field the citation needs, so its details can be filled in. */
export interface CitationGap {
  place: PlaceInfo;
  missing: string[];
}

/** The issues and series in an export whose citations are incomplete (or impossible: an issue Longbox can't place). */
export function citationGaps(entries: ExportEntry[]): CitationGap[] {
  const seen = new Set<string>();
  const out: CitationGap[] = [];
  for (const e of entries) {
    const k = placeKey(e);
    if (seen.has(k)) continue;
    seen.add(k);
    // A note on a character in general cites nothing.
    if (e.place.kind === 'character') continue;
    const missing = e.place.cite ? missingFields(e.place.cite) : ['series details'];
    if (missing.length) out.push({ place: e.place, missing });
  }
  return out;
}

function longDate(at: number): string {
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** A heading's text with Markdown's own characters left alone. */
function plain(s: string): string {
  return s.replace(/([\\`*_[\]#<>])/g, '\\$1');
}

export interface MarkdownOptions {
  style?: CitationStyle;
  /** Where each box's image is: its path in Dropbox (the default), or in an images folder next to the file (the ZIP export), for the notes whose image is in it. */
  images?: { kind: 'dropbox' } | { kind: 'folder'; have: Set<string> };
  now?: number;
  /** The heading, for a chapter of notes ("Notes on Hazel"); "Notes from Longbox" by default. */
  title?: string;
}

/** A YAML string, quoted. */
function yaml(s: string): string {
  return JSON.stringify(s);
}

/** Notes as one Markdown file: grouped by series and issue, each issue under its citation, each note with a short header. */
export function notesToMarkdown(entries: ExportEntry[], opts: MarkdownOptions = {}): string {
  const style = opts.style ?? 'mla';
  const now = opts.now ?? Date.now();
  const images = opts.images ?? { kind: 'dropbox' };
  const lines: string[] = [];
  const title = opts.title?.trim() || 'Notes from Longbox';
  lines.push('---', `title: ${yaml(title)}`, `exported: ${new Date(now).toISOString()}`, `notes: ${entries.length}`, `citation_style: ${STYLE_NAMES[style]}`, '---', '');
  lines.push(`# ${title}`, '', `Exported ${longDate(now)}. ${entries.length} ${entries.length === 1 ? 'note' : 'notes'}.`, '');
  let series: string | null = null;
  let place: string | null = null;
  for (const e of entries) {
    const sKey = e.place.series?.key ?? `label:${e.place.label}`;
    if (sKey !== series) {
      series = sKey;
      place = null;
      lines.push(`## ${plain(e.place.series?.name ?? e.place.label)}`, '');
    }
    const pKey = placeKey(e);
    if (pKey !== place) {
      place = pKey;
      lines.push(`### ${e.place.kind === 'series' ? 'The series' : e.place.kind === 'character' ? 'The character' : e.place.kind === 'run' ? `Issues ${plain(runWords((e.place.run ?? []).map(issueKeyWords)))}` : plain(e.place.label)}`, '');
      if (e.place.cite) {
        lines.push(`> ${citation(e.place.cite, style)}`, '');
        const missing = missingFields(e.place.cite);
        if (missing.length) lines.push(`*Citation incomplete: Longbox doesn't know the ${missing.join(', ')}.*`, '');
      }
    }
    const pos = notePosition(e);
    const head = e.place.kind === 'character' ? [`character: ${yaml(e.place.label)}`] : [`series: ${yaml(e.place.series?.name ?? e.place.label)}`];
    if (e.place.kind === 'issue') head.push(`issue: ${yaml(e.place.label)}`);
    if (e.place.kind === 'run') head.push(`issues: ${yaml(e.place.label)}`);
    if (pos) head.push(`page: ${yaml(pos.cite)}`, `file_page: ${pos.filePage}`);
    const subjects = noteSubjects(e.note);
    if (subjects.length) head.push(`subjects: [${subjects.map((x) => yaml(x.name)).join(', ')}]`);
    if (e.note.tags?.length) head.push(`tags: [${e.note.tags.map(yaml).join(', ')}]`);
    lines.push('```yaml', ...head, '```', '');
    if (pos) {
      const where = `${pos.rect ? 'A part of the page, ' : ''}${pos.cite}${pos.printed != null ? ` (page ${pos.filePage} of the file)` : ''}`;
      lines.push(`**${plain(where)}**`, '');
      if (pos.image) {
        if (images.kind === 'folder') {
          if (images.have.has(e.id)) lines.push(`![${plain(where)}](images/${e.id}.jpg)`, '');
        } else lines.push(`*Image: Dropbox${pos.image}*`, '');
      }
    }
    const quote = noteQuote(e.note);
    if (quote) lines.push(...quote.split('\n').map((l, i, all) => `> ${i === 0 ? '“' : ''}${l}${i === all.length - 1 ? '”' : ''}`), '');
    if (e.note.text.trim() || !quote) lines.push(e.note.text.trim() || '*(empty note)*', '');
    const meta = [`Written ${longDate(e.note.createdAt)}`];
    if (e.note.updatedAt - e.note.createdAt > 60_000) meta.push(`changed ${longDate(e.note.updatedAt)}`);
    if (e.note.tags?.length) meta.push(`tags: ${e.note.tags.map((t) => `#${t}`).join(' ')}`);
    if (e.note.conflictOf) meta.push('the other version of a note changed on two devices at once');
    lines.push(`<small>${meta.join(' · ')}</small>`, '', '---', '');
  }
  return `${lines.join('\n').replace(/\n---\n\n$/, '\n')}`;
}

export const NOTES_FORMAT = 'longbox-notes';

/** Notes as JSON: every field, with each one's citation worked out in both styles. */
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
        ...(e.place.run ? { issues: e.place.run } : {}),
        label: e.place.label,
        series: e.place.series?.name ?? null,
        issue: e.place.comic?.number ?? (e.place.issueKey && !e.place.issueKey.startsWith('@') ? e.place.issueKey : null),
        citation: e.place.cite ? { mla: mlaCitation(e.place.cite), chicago: citation(e.place.cite, 'chicago'), ...e.place.cite } : null,
        comicVineIssueId: e.place.comic?.cvIssueId ?? null,
        file: e.place.comic?.file.path ?? null,
        text: e.note.text,
        quote: noteQuote(e.note),
        subjects: noteSubjects(e.note),
        tags: e.note.tags ?? [],
        noteLabel: e.note.label ?? null,
        createdAt: new Date(e.note.createdAt).toISOString(),
        updatedAt: new Date(e.note.updatedAt).toISOString(),
        anchor: e.note.anchor,
        ...(e.note.crop ? { crop: e.note.crop } : {}),
        ...(() => {
          const pos = notePosition(e);
          return pos
            ? { page: { file: pos.filePage, printed: pos.printed, cite: pos.cite }, region: pos.rect, image: pos.image, citationWithPage: e.place.cite ? withPage(mlaCitation(e.place.cite), pos.cite) : null, chicagoWithPage: e.place.cite ? withPage(citation(e.place.cite, 'chicago'), pageInStyle(pos.cite, 'chicago')) : null }
            : {};
        })(),
        ...(e.note.conflictOf ? { otherVersionOf: e.note.conflictOf } : {}),
      })),
    },
    null,
    2,
  );
}
