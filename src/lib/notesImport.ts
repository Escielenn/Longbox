/**
 * Reading notes back in from Longbox's own export: the JSON file, or the
 * ZIP (whose notes.json and images it uses). Notes come back under their own
 * ids, so a note already here merges with its copy the way synced notes do:
 * the newer one wins, and two different changes are both kept. Anything in
 * the file that isn't a note Longbox can read is skipped, never trusted.
 */
import { strFromU8, unzipSync } from 'fflate';
import { cleanRect, cleanSubjects, cleanTags, isAnnotation, MAX_NOTE_LENGTH, MAX_QUOTE_LENGTH, mergeAnnotation, noteRun, runAnchor } from './annotations';
import { NOTES_FORMAT } from './annotationExport';
import { cleanFingerprint } from './pageFingerprint';
import type { Annotation, AnnotationAnchor } from './types';

export interface ImportedNote {
  id: string;
  note: Annotation;
  /** The image of its box, when the ZIP had it. */
  image: Uint8Array | null;
}

export class NotesImportError extends Error {}

function isObject(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

function time(x: unknown): number | null {
  if (typeof x === 'number' && Number.isFinite(x)) return x;
  if (typeof x !== 'string') return null;
  const t = Date.parse(x);
  return Number.isFinite(t) ? t : null;
}

/** An anchor from the file, with only the fields Longbox knows, each checked. */
function cleanAnchor(x: unknown): AnnotationAnchor | null {
  if (!isObject(x) || typeof x.key !== 'string' || !x.key || x.key.length > 500) return null;
  if (x.kind === 'series') {
    const run = noteRun({ kind: 'series', key: x.key, issues: x.issues as string[] });
    return run ? runAnchor(x.key, run) : { kind: 'series', key: x.key };
  }
  if (x.kind !== 'issue') return null;
  const a: Extract<AnnotationAnchor, { kind: 'issue' }> = { kind: 'issue', key: x.key };
  if (typeof x.f === 'string' && x.f.length < 200) a.f = x.f;
  if (typeof x.h === 'string' && x.h.length < 200) a.h = x.h;
  if (typeof x.page === 'number' && Number.isInteger(x.page) && x.page >= 0 && x.page <= 100_000) {
    a.page = x.page;
    const rect = cleanRect(x.rect);
    if (rect) a.rect = rect;
    const fp = cleanFingerprint(x.fp);
    if (fp) a.fp = fp;
  }
  return a;
}

const ID = /^[0-9a-f]{16}(-c\d+)?$/;

/** The notes in an exported JSON file's text. Throws NotesImportError when it isn't one. */
export function parseNotesJson(text: string, images: Map<string, Uint8Array> = new Map()): ImportedNote[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new NotesImportError('That file isn’t a Longbox notes export (it isn’t JSON).');
  }
  if (!isObject(data) || data.format !== NOTES_FORMAT || !Array.isArray(data.notes)) throw new NotesImportError('That file isn’t a Longbox notes export.');
  const out: ImportedNote[] = [];
  for (const x of data.notes) {
    if (!isObject(x) || typeof x.id !== 'string' || !ID.test(x.id)) continue;
    const anchor = cleanAnchor(x.anchor);
    const createdAt = time(x.createdAt);
    const updatedAt = time(x.updatedAt);
    if (!anchor || typeof x.text !== 'string' || createdAt == null || updatedAt == null) continue;
    const note: Annotation = { anchor, text: x.text.slice(0, MAX_NOTE_LENGTH), createdAt, updatedAt };
    const label = typeof x.noteLabel === 'string' ? x.noteLabel : typeof x.label === 'string' ? x.label : null;
    if (label) note.label = label.slice(0, 300);
    const tags = cleanTags(Array.isArray(x.tags) ? x.tags.filter((t): t is string => typeof t === 'string') : []);
    if (tags.length) note.tags = tags;
    const subjects = cleanSubjects(x.subjects);
    if (subjects.length) note.subjects = subjects;
    if (typeof x.quote === 'string' && x.quote.trim()) note.quote = x.quote.trim().slice(0, MAX_QUOTE_LENGTH);
    if (typeof x.otherVersionOf === 'string' && ID.test(x.otherVersionOf)) note.conflictOf = x.otherVersionOf;
    const image = images.get(x.id) ?? null;
    const crop = time(x.crop);
    if (anchor.kind === 'issue' && anchor.rect && (crop != null || image)) note.crop = crop ?? updatedAt;
    if (!isAnnotation(note)) continue;
    out.push({ id: x.id, note, image });
  }
  return out;
}

/** The notes in an export file: the JSON itself, or the ZIP holding notes.json and its images. */
export function parseNotesFile(bytes: Uint8Array): ImportedNote[] {
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!zip) return parseNotesJson(new TextDecoder().decode(bytes));
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name === 'notes.json' || /^images\/[0-9a-f-c]+\.jpg$/.test(f.name) });
  } catch {
    throw new NotesImportError('That ZIP couldn’t be opened.');
  }
  if (!files['notes.json']) throw new NotesImportError('That ZIP has no notes.json: it isn’t a Longbox notes export.');
  const images = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(files)) {
    const m = /^images\/(.+)\.jpg$/.exec(name);
    if (m) images.set(m[1], data);
  }
  return parseNotesJson(strFromU8(files['notes.json']), images);
}

export interface ImportPlan {
  /** Notes to write, merged with the copies already here. */
  notes: Record<string, Annotation>;
  added: number;
  updated: number;
  unchanged: number;
  /** Changed both here and in the file: both versions kept. */
  conflicts: number;
}

/** What importing would do to the notes already here. */
export function planImport(incoming: ImportedNote[], have: Record<string, Annotation>): ImportPlan {
  const plan: ImportPlan = { notes: {}, added: 0, updated: 0, unchanged: 0, conflicts: 0 };
  for (const { id, note } of incoming) {
    const mine = have[id];
    if (!mine) {
      plan.notes[id] = note;
      plan.added++;
      continue;
    }
    const { note: merged, copy } = mergeAnnotation(id, mine, note);
    if (JSON.stringify(merged) === JSON.stringify(mine) && !copy) {
      plan.unchanged++;
      continue;
    }
    plan.notes[id] = merged;
    if (copy && !have[copy[0]]) {
      plan.notes[copy[0]] = copy[1];
      plan.conflicts++;
    } else plan.updated++;
  }
  return plan;
}
