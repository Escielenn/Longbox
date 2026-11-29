/**
 * Notes and marginalia ("annotations" in the code, since "notes" there
 * already means ratings and print copies): merging copies from several
 * devices, and finding the notes for an issue or a series.
 *
 * Each note merges on its own, the newest change winning. When two devices
 * changed the same note before either synced, the losing version is kept as
 * a separate note marked as the other version ("conflict copy"), so no
 * writing is ever lost. A note keeps when it changed before (prev), which is
 * how a merge tells an edit made on top of another from two made at once.
 */
import { stableJson, SYNC_VERSION } from './merge';
import type { Annotation, AnnotationAnchor, NoteRect, NoteSubject, NoteSubjectKind, SyncedAnnotations } from './types';

/** How many earlier change times a note keeps. */
const PREV_KEPT = 30;

/** The 16 parts notes are spread over in Dropbox, by the first character of their id. */
export const ANNOTATION_PARTS = '0123456789abcdef'.split('');

/** A new note id: 16 random hex characters (its first one picks the part it's saved in). */
export function newAnnotationId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Which part a note is saved in: the first character of its id. */
export function annotationPartOf(id: string): string {
  const c = id.charAt(0).toLowerCase();
  if (/^[0-9a-f]$/.test(c)) return c;
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return ANNOTATION_PARTS[h % 16];
}

function isObject(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

export function isSyncedAnnotations(x: unknown): x is SyncedAnnotations {
  const v = isObject(x) ? x.version : undefined;
  return isObject(x) && typeof v === 'number' && Number.isInteger(v) && v >= 1 && isObject(x.notes);
}

/** A note as read from a file: anything that isn't one is skipped rather than trusted. */
export function isAnnotation(x: unknown): x is Annotation {
  if (!isObject(x) || typeof x.updatedAt !== 'number') return false;
  if (x.deleted) return true;
  const a = x.anchor;
  return typeof x.text === 'string' && isObject(a) && (a.kind === 'issue' || a.kind === 'series') && typeof a.key === 'string';
}

/** Did these two say different things (not just at different times)? */
function differ(a: Annotation, b: Annotation): boolean {
  return (
    a.text !== b.text ||
    (a.quote ?? '') !== (b.quote ?? '') ||
    stableJson(a.tags ?? []) !== stableJson(b.tags ?? []) ||
    stableJson(a.subjects ?? []) !== stableJson(b.subjects ?? []) ||
    stableJson(a.anchor) !== stableJson(b.anchor)
  );
}

/** Was `b` written on top of `a` (a is one of b's earlier versions)? */
function builtOn(b: Annotation, a: Annotation): boolean {
  return a.updatedAt === b.updatedAt || (b.prev ?? []).includes(a.updatedAt);
}

/** The newer of two copies of one note; on a tie the same one on every device. */
function newerCopy(a: Annotation, b: Annotation): Annotation {
  if (a.updatedAt !== b.updatedAt) return b.updatedAt > a.updatedAt ? b : a;
  return stableJson(b) < stableJson(a) ? b : a;
}

function joinPrev(a: Annotation, b: Annotation, also: number[]): number[] {
  const all = new Set([...(a.prev ?? []), ...(b.prev ?? []), ...also]);
  return [...all].sort((x, y) => y - x).slice(0, PREV_KEPT);
}

/** The id the other version of a note is kept under: the same on every device, and in the same part. */
export function conflictId(id: string, loser: Annotation): string {
  return `${id}-c${loser.updatedAt}`;
}

/**
 * Two copies of one note. Returns the note to keep, and the other version
 * when the two were changed at once and say different things.
 */
export function mergeAnnotation(id: string, a: Annotation, b: Annotation): { note: Annotation; copy?: [string, Annotation] } {
  if (stableJson(a) === stableJson(b)) return { note: a };
  const winner = newerCopy(a, b);
  const loser = winner === a ? b : a;
  const atOnce = !builtOn(winner, loser) && !builtOn(loser, winner);
  const note: Annotation = { ...winner };
  const prev = joinPrev(a, b, atOnce ? [loser.updatedAt] : []);
  if (prev.length) note.prev = prev;
  if (atOnce && !winner.deleted && !loser.deleted && differ(winner, loser)) {
    const { prev: _p, ...rest } = loser;
    return { note, copy: [conflictId(id, loser), { ...rest, conflictOf: id, updatedAt: loser.updatedAt }] };
  }
  return { note };
}

/** Two sets of notes, note by note. */
export function mergeAnnotationRecords(a: Record<string, Annotation>, b: Record<string, Annotation>): Record<string, Annotation> {
  const out: Record<string, Annotation> = {};
  for (const [k, v] of Object.entries(a)) if (isAnnotation(v)) out[k] = v;
  const copies: Array<[string, Annotation]> = [];
  for (const [k, v] of Object.entries(b)) {
    if (!isAnnotation(v)) continue;
    const mine = out[k];
    if (!mine) {
      out[k] = v;
      continue;
    }
    const { note, copy } = mergeAnnotation(k, mine, v);
    out[k] = note;
    if (copy) copies.push(copy);
  }
  // A copy already made (on either side) is kept as it is.
  for (const [k, v] of copies) if (!out[k]) out[k] = v;
  return out;
}

export function mergeAnnotations(local: SyncedAnnotations, remote: SyncedAnnotations): SyncedAnnotations {
  return { ...remote, ...local, version: SYNC_VERSION, notes: mergeAnnotationRecords(local.notes ?? {}, remote.notes ?? {}) };
}

/** Does this device know something about notes that this copy doesn't? */
export function annotationsHaveNews(local: SyncedAnnotations, remote: SyncedAnnotations | null): boolean {
  if (!remote) return Object.keys(local.notes).length > 0;
  for (const [k, v] of Object.entries(local.notes)) {
    const r = remote.notes?.[k];
    if (!r) return true;
    if (stableJson(r) === stableJson(v)) continue;
    const { note, copy } = mergeAnnotation(k, r, v);
    if (stableJson(note) !== stableJson(r)) return true;
    if (copy && !remote.notes[copy[0]]) return true;
  }
  return false;
}

/** One set of notes as the 16 parts it's saved in. */
export function splitAnnotations(a: SyncedAnnotations): Record<string, SyncedAnnotations> {
  const parts: Record<string, SyncedAnnotations> = {};
  for (const k of ANNOTATION_PARTS) parts[k] = { version: SYNC_VERSION, notes: {} };
  for (const [id, n] of Object.entries(a.notes)) parts[annotationPartOf(id)].notes[id] = n;
  return parts;
}

/** The parts put back together, any of them missing. */
export function joinAnnotations(parts: Iterable<SyncedAnnotations | null | undefined>): SyncedAnnotations {
  const notes: Record<string, Annotation> = {};
  for (const p of parts) if (p) for (const [k, v] of Object.entries(p.notes)) if (isAnnotation(v)) notes[k] = v;
  return { version: SYNC_VERSION, notes };
}

// --- Writing ---------------------------------------------------------------------

/** Tags as typed: trimmed, lower-case, spaces as hyphens, each once, in the order given. */
export function cleanTags(tags: Iterable<string>): string[] {
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-').slice(0, 60);
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 40);
}

/** Tags typed into one box, separated by commas. */
export function parseTags(text: string): string[] {
  return cleanTags(text.split(','));
}

/** The longest note kept, in characters (about 40 pages of text). */
export const MAX_NOTE_LENGTH = 100_000;

/** The longest quotation kept, in characters. */
export const MAX_QUOTE_LENGTH = 5_000;

const SUBJECT_KINDS: NoteSubjectKind[] = ['character', 'creator', 'storyline', 'series', 'other'];

/** Subjects as given (or read from a file): each a known kind with a name, each once, at most 40. */
export function cleanSubjects(list: unknown): NoteSubject[] {
  if (!Array.isArray(list)) return [];
  const out: NoteSubject[] = [];
  const seen = new Set<string>();
  for (const x of list) {
    if (!isObject(x) || !SUBJECT_KINDS.includes(x.kind as NoteSubjectKind) || typeof x.name !== 'string') continue;
    const name = x.name.trim().replace(/\s+/g, ' ').slice(0, 120);
    if (!name) continue;
    const kind = x.kind as NoteSubjectKind;
    const key = kind === 'other' || typeof x.key !== 'string' ? '' : x.key;
    const id = subjectId({ kind, key, name });
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ kind: key ? kind : 'other', key, name });
  }
  return out.slice(0, 40);
}

/** One key for a subject: "character:4005-1234", or "other:rorschach" for one typed with no match. */
export function subjectId(s: NoteSubject): string {
  return s.key ? `${s.kind}:${s.key}` : `other:${s.name.trim().toLowerCase()}`;
}

/** A note's subjects, as safe to show (a synced file might hold anything). */
export function noteSubjects(note: Annotation): NoteSubject[] {
  return note.subjects ? cleanSubjects(note.subjects) : [];
}

/** A note's quotation, or null. */
export function noteQuote(note: Annotation): string | null {
  return typeof note.quote === 'string' && note.quote.trim() ? note.quote.trim() : null;
}

/** What a note's change can touch. */
export type AnnotationPatch = Partial<Pick<Annotation, 'text' | 'tags' | 'anchor' | 'label' | 'crop' | 'subjects' | 'quote'>>;

/** A changed copy of a note, with when it changed before. */
export function editedAnnotation(prev: Annotation, patch: AnnotationPatch, now: number): Annotation {
  const at = Math.max(now, prev.updatedAt + 1);
  const next: Annotation = { ...prev, ...patch, updatedAt: at, prev: [prev.updatedAt, ...(prev.prev ?? [])].slice(0, PREV_KEPT) };
  if ('tags' in patch) {
    if (patch.tags?.length) next.tags = cleanTags(patch.tags);
    else delete next.tags;
  }
  if ('text' in patch) next.text = (patch.text ?? '').slice(0, MAX_NOTE_LENGTH);
  if ('crop' in patch && patch.crop == null) delete next.crop;
  if ('subjects' in patch) {
    const subjects = cleanSubjects(patch.subjects);
    if (subjects.length) next.subjects = subjects;
    else delete next.subjects;
  }
  if ('quote' in patch) {
    const q = (patch.quote ?? '').trim().slice(0, MAX_QUOTE_LENGTH);
    if (q) next.quote = q;
    else delete next.quote;
  }
  return next;
}

// --- Characters ------------------------------------------------------------------

const CHARACTER_PREFIX = '@character:';

/** The anchor for a note on a character in general (see AnnotationAnchor). */
export function characterAnchor(key: string): AnnotationAnchor {
  return { kind: 'series', key: `${CHARACTER_PREFIX}${key}` };
}

/** The character a note is on, for a note on a character; otherwise null. */
export function anchorCharacter(anchor: AnnotationAnchor): string | null {
  return anchor.kind === 'series' && anchor.key.startsWith(CHARACTER_PREFIX) ? anchor.key.slice(CHARACTER_PREFIX.length) : null;
}

// --- Runs of issues ---------------------------------------------------------------

/** The most issues one note can be on. */
export const MAX_RUN = 200;

/** The issues a note on a run is on (their issue keys, each once), or null for any other note. */
export function noteRun(anchor: AnnotationAnchor): string[] | null {
  if (anchor.kind !== 'series' || !Array.isArray(anchor.issues) || anchorCharacter(anchor)) return null;
  const out: string[] = [];
  for (const k of anchor.issues) if (typeof k === 'string' && k && !k.includes('#') && !out.includes(k)) out.push(k);
  return out.length ? out.slice(0, MAX_RUN) : null;
}

/** The anchor for a note on these issues of a series (one issue alone is still a run of one). */
export function runAnchor(seriesKey: string, issues: string[]): AnnotationAnchor {
  return { kind: 'series', key: seriesKey, issues: [...new Set(issues)].slice(0, MAX_RUN) };
}

/** "#1–#6", "#3", or "#1, #3 and #4" when the issues aren't one after another in the list given. */
export function runWords(labels: string[]): string {
  if (!labels.length) return '';
  if (labels.length === 1) return labels[0];
  return `${labels[0]}–${labels[labels.length - 1]}`;
}

// --- Pages and boxes -------------------------------------------------------------

/** The page a note is on (zero-based), or null for a note on a whole issue or series. Anything odd in a synced file counts as no page. */
export function notePage(note: Annotation): number | null {
  const a = note.anchor;
  if (a.kind !== 'issue' || typeof a.page !== 'number' || !Number.isInteger(a.page) || a.page < 0 || a.page > 100_000) return null;
  return a.page;
}

/** The smallest box kept, as a fraction of the page: about a word balloon's tail. */
export const MIN_RECT = 0.01;

/** A box kept inside the page, or null when it isn't a usable box. */
export function cleanRect(r: unknown): NoteRect | null {
  if (!isObject(r)) return null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
  let x = n(r.x);
  let y = n(r.y);
  let w = n(r.w);
  let h = n(r.h);
  if ([x, y, w, h].some(Number.isNaN)) return null;
  x = Math.min(Math.max(x, 0), 1);
  y = Math.min(Math.max(y, 0), 1);
  w = Math.min(Math.max(w, 0), 1 - x);
  h = Math.min(Math.max(h, 0), 1 - y);
  if (w < MIN_RECT || h < MIN_RECT) return null;
  const r4 = (v: number) => Math.round(v * 10000) / 10000;
  return { x: r4(x), y: r4(y), w: r4(w), h: r4(h) };
}

/** The box a note is about on its page, or null for a note on the whole page (or no page). */
export function noteRect(note: Annotation): NoteRect | null {
  if (notePage(note) == null || note.anchor.kind !== 'issue') return null;
  return cleanRect(note.anchor.rect);
}

/** A box from two corners, in fractions of the page, in any order. */
export function rectFromCorners(ax: number, ay: number, bx: number, by: number): NoteRect | null {
  return cleanRect({ x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) });
}

/** The live notes on each page of one issue, in the order given. */
export function notesByPage(ids: string[], notes: Record<string, Annotation>): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const id of ids) {
    const n = notes[id];
    if (!n || n.deleted) continue;
    const p = notePage(n);
    if (p == null) continue;
    out.set(p, [...(out.get(p) ?? []), id]);
  }
  return out;
}

// --- Finding notes ---------------------------------------------------------------

/** What the app needs to place a note: the issue or series it belongs to. */
export interface AnnotationPlace {
  /** The issue's note key, for an issue note. */
  issueKey: string | null;
  /** The series it's in (an issue note's series, or the series a series note is on); "" for a note on a character. */
  seriesKey: string;
  /** The character, for a note on a character. */
  characterKey: string | null;
  /** The issue keys, for a note on a run of issues. */
  run?: string[];
}

/** Where notes are, for showing marks and lists without looking through all of them each time. */
export interface AnnotationIndex {
  /** Live notes, newest first. */
  all: Array<{ id: string; note: Annotation; place: AnnotationPlace }>;
  /** Issue notes by issue note key, with the notes on runs that take the issue in. */
  byIssue: Map<string, string[]>;
  /** Notes on the series itself (and on runs of its issues), by series key. */
  bySeries: Map<string, string[]>;
  /** Every note in a series (its own and its issues'), by series key. */
  inSeries: Map<string, number>;
  /** Every tag in use, with how many notes have it, most used first. */
  tags: Array<{ tag: string; count: number }>;
  /**
   * Notes by what they're about, by subjectId: a note naming Rorschach as a
   * subject, or written on his character page, is under "character:<key>".
   */
  bySubject: Map<string, string[]>;
  /** Every subject in use, with how many notes have it, most used first. */
  subjects: Array<{ subject: NoteSubject; id: string; count: number }>;
}

/**
 * Where each live note goes. `fileKeys` maps a Dropbox file id to the note
 * key of the comic it now is, so an issue note follows its file into a
 * renamed or merged series.
 */
export function indexAnnotations(a: SyncedAnnotations, fileKeys: Map<string, string>): AnnotationIndex {
  const all: AnnotationIndex['all'] = [];
  const byIssue = new Map<string, string[]>();
  const bySeries = new Map<string, string[]>();
  const inSeries = new Map<string, number>();
  const tagCounts = new Map<string, number>();
  const bySubject = new Map<string, string[]>();
  const subjectInfo = new Map<string, NoteSubject>();
  const addSubject = (sid: string, s: NoteSubject, id: string) => {
    const list = bySubject.get(sid) ?? [];
    if (list.includes(id)) return;
    list.push(id);
    bySubject.set(sid, list);
    if (!subjectInfo.has(sid)) subjectInfo.set(sid, s);
  };
  for (const [id, note] of Object.entries(a.notes)) {
    if (note.deleted || !isAnnotation(note)) continue;
    const place = placeOf(note.anchor, fileKeys);
    all.push({ id, note, place });
    if (place.characterKey) addSubject(`character:${place.characterKey}`, { kind: 'character', key: place.characterKey, name: note.label ?? place.characterKey }, id);
    else {
      if (place.issueKey) byIssue.set(place.issueKey, [...(byIssue.get(place.issueKey) ?? []), id]);
      else bySeries.set(place.seriesKey, [...(bySeries.get(place.seriesKey) ?? []), id]);
      // A note on a run is on each of its issues too.
      for (const k of place.run ?? []) {
        const key = `${place.seriesKey}#${k}`;
        byIssue.set(key, [...(byIssue.get(key) ?? []), id]);
      }
      inSeries.set(place.seriesKey, (inSeries.get(place.seriesKey) ?? 0) + 1);
    }
    for (const t of note.tags ?? []) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    for (const s of noteSubjects(note)) addSubject(subjectId(s), s, id);
  }
  all.sort((x, y) => y.note.updatedAt - x.note.updatedAt || (x.id < y.id ? -1 : 1));
  const order = new Map(all.map((e, i) => [e.id, i]));
  const byOrder = (x: string, y: string) => order.get(x)! - order.get(y)!;
  for (const ids of byIssue.values()) ids.sort(byOrder);
  for (const ids of bySeries.values()) ids.sort(byOrder);
  for (const ids of bySubject.values()) ids.sort(byOrder);
  const tags = [...tagCounts.entries()].map(([tag, count]) => ({ tag, count })).sort((x, y) => y.count - x.count || (x.tag < y.tag ? -1 : 1));
  const subjects = [...bySubject.entries()]
    .map(([sid, ids]) => ({ subject: subjectInfo.get(sid)!, id: sid, count: ids.length }))
    .sort((x, y) => y.count - x.count || x.subject.name.localeCompare(y.subject.name));
  return { all, byIssue, bySeries, inSeries, tags, bySubject, subjects };
}

/** The series key of an issue note key ("saga#54" is in "saga"). */
export function seriesOfIssueKey(key: string): string {
  const i = key.indexOf('#');
  return i < 0 ? key : key.slice(0, i);
}

function placeOf(anchor: AnnotationAnchor, fileKeys: Map<string, string>): AnnotationPlace {
  const character = anchorCharacter(anchor);
  if (character) return { issueKey: null, seriesKey: '', characterKey: character };
  if (anchor.kind === 'series') {
    const run = noteRun(anchor);
    return run ? { issueKey: null, seriesKey: anchor.key, characterKey: null, run } : { issueKey: null, seriesKey: anchor.key, characterKey: null };
  }
  const key = (anchor.f && fileKeys.get(anchor.f)) || anchor.key;
  return { issueKey: key, seriesKey: seriesOfIssueKey(key), characterKey: null };
}

export const EMPTY_INDEX: AnnotationIndex = { all: [], byIssue: new Map(), bySeries: new Map(), inSeries: new Map(), tags: [], bySubject: new Map(), subjects: [] };

/** Text folded for matching: lower case, accents off. */
function fold(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Does this note hold every word of the search (in its text, quotation, tags, subjects, or what it's about)? */
export function noteMatches(note: Annotation, about: string, q: string): boolean {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  const subjects = noteSubjects(note)
    .map((s) => s.name)
    .join(' ');
  const hay = fold(`${note.text}\n${noteQuote(note) ?? ''}\n${about}\n${subjects}\n${(note.tags ?? []).map((t) => `#${t} ${t}`).join(' ')}`);
  return words.every((w) => hay.includes(w));
}
