/**
 * Links between notes and the things in your library: [[Saga #1]], [[Saga]],
 * [[Hazel]], [[Brian K. Vaughan]] or [[Saga Chapter One]] in a note's text
 * link to that issue, series, character, creator or storyline. Whatever a
 * note links to lists the notes that link to it, so a note on one issue can
 * point at another and be found from there. A name Longbox can't find stays
 * as written, and links as soon as it can.
 */
import type { AnnotationIndex } from './annotations';
import type { Comic, Library } from './library';
import type { Route } from '../router';

/** [[name]], on one line, at most 120 characters. */
const LINK_RE = /\[\[([^[\]\n]{1,120})\]\]/g;

/** The names a note's text links to, as written, each once. */
export function noteLinkNames(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(LINK_RE)) {
    const name = m[1].trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/** Split a line around its [[links]]: text, then a link's name, then text... (odd entries are names). */
export function splitLinks(text: string): string[] {
  return text.split(/\[\[([^[\]\n]{1,120})\]\]/);
}

export type LinkKind = 'issue' | 'series' | 'character' | 'creator' | 'storyline';

/** What a [[name]] links to. */
export interface LinkTarget {
  /** "issue:saga#1", "series:saga", "character:hazel": the same as a subject's id for characters, creators and storylines. */
  id: string;
  kind: LinkKind;
  name: string;
  route: Route;
  /** For an issue you have: its comic, to open its card. */
  comic?: Comic;
}

export function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** "#1", "No. 1" and "1" are the same issue number. */
function issueForms(seriesName: string, number: string): string[] {
  return [`${seriesName} #${number}`, `${seriesName} no. ${number}`, `${seriesName} ${number}`].map(fold);
}

interface Resolver {
  library: Library;
  byName: Map<string, LinkTarget>;
}

let cached: Resolver | null = null;

/** Every name a link can use, worked out once for each library. */
function resolver(library: Library): Resolver {
  if (cached?.library === library) return cached;
  const byName = new Map<string, LinkTarget>();
  // The first to claim a name keeps it: an issue's own label, a series' name, other ways of
  // writing an issue ("Saga 1", "Saga No. 1"), then characters, creators and storylines.
  const put = (name: string, t: LinkTarget) => {
    const k = fold(name);
    if (k && !byName.has(k)) byName.set(k, t);
  };
  const issues: Array<{ names: string[]; c: Comic; t: LinkTarget }> = [];
  for (const se of library.series) {
    const names = se.volumeLabel ? [`${se.name} (${se.volumeLabel})`, se.name] : [se.name];
    for (const c of se.comics) {
      if (!c.number) continue;
      const t: LinkTarget = { id: `issue:${c.noteKey}`, kind: 'issue', name: c.label, route: { name: 'seriesDetail', key: se.key }, comic: c };
      put(c.label, t);
      issues.push({ names, c, t });
    }
  }
  for (const se of library.series) {
    const t: LinkTarget = { id: `series:${se.key}`, kind: 'series', name: se.name, route: { name: 'seriesDetail', key: se.key } };
    if (se.volumeLabel) put(`${se.name} (${se.volumeLabel})`, t);
    put(se.name, t);
  }
  for (const { names, c, t } of issues) for (const n of names) for (const f of issueForms(n, c.number!)) put(f, t);
  for (const c of library.characters) put(c.name, { id: `character:${c.key}`, kind: 'character', name: c.name, route: { name: 'characterDetail', key: c.key } });
  for (const c of library.creators) put(c.name, { id: `creator:${c.key}`, kind: 'creator', name: c.name, route: { name: 'creatorDetail', key: c.key } });
  for (const st of library.storylines) put(st.name, { id: `storyline:${st.key}`, kind: 'storyline', name: st.name, route: { name: 'storylineDetail', key: st.key } });
  cached = { library, byName };
  return cached;
}

/** What a [[name]] links to, or null when nothing in the library has that name. */
export function resolveLink(library: Library, name: string): LinkTarget | null {
  return resolver(library).byName.get(fold(name)) ?? null;
}

/** Names to offer while a link is being typed, best first: issues, series, then the rest. */
export function suggestLinks(library: Library, typed: string, limit = 8): LinkTarget[] {
  const q = fold(typed);
  if (q.length < 2) return [];
  const best = new Map<string, { t: LinkTarget; r: number }>();
  for (const [name, t] of resolver(library).byName) {
    const r = name.startsWith(q) ? 0 : name.split(/[^a-z0-9]+/).some((w) => w.startsWith(q)) ? 1 : name.includes(q) ? 2 : -1;
    if (r < 0) continue;
    const had = best.get(t.id);
    if (!had || r < had.r) best.set(t.id, { t, r });
  }
  const found = [...best.values()];
  const order: LinkKind[] = ['issue', 'series', 'character', 'creator', 'storyline'];
  found.sort((a, b) => a.r - b.r || order.indexOf(a.t.kind) - order.indexOf(b.t.kind) || a.t.name.length - b.t.name.length || a.t.name.localeCompare(b.t.name, undefined, { numeric: true }));
  return found.slice(0, limit).map((f) => f.t);
}

/** The [[link]] being typed just before the caret, if any: its name so far and where its brackets start. */
export function linkBeingTyped(text: string, caret: number): { typed: string; start: number } | null {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf('[[');
  if (start < 0) return null;
  const typed = before.slice(start + 2);
  if (/[\]\n]/.test(typed) || typed.length > 120) return null;
  return { typed, start };
}

/** The text with the link being typed finished as [[name]], and where the caret goes after it. */
export function finishLink(text: string, caret: number, name: string): { text: string; caret: number } | null {
  const at = linkBeingTyped(text, caret);
  if (!at) return null;
  let rest = text.slice(caret);
  // Typed inside a pair the editor already closed: use those brackets.
  if (rest.startsWith(']]')) rest = rest.slice(2);
  const link = `[[${name}]]`;
  return { text: text.slice(0, at.start) + link + rest, caret: at.start + link.length };
}

let linksCached: { index: AnnotationIndex; library: Library; byTarget: Map<string, string[]>; targets: Map<string, LinkTarget> } | null = null;

function linkData(index: AnnotationIndex, library: Library) {
  if (linksCached?.index === index && linksCached.library === library) return linksCached;
  const byTarget = new Map<string, string[]>();
  const targets = new Map<string, LinkTarget>();
  for (const e of index.all) {
    for (const name of noteLinkNames(e.note.text)) {
      const t = resolveLink(library, name);
      if (!t) continue;
      const list = byTarget.get(t.id) ?? [];
      if (!list.includes(e.id)) list.push(e.id);
      byTarget.set(t.id, list);
      targets.set(t.id, t);
    }
  }
  linksCached = { index, library, byTarget, targets };
  return linksCached;
}

/** The notes linking to each thing, by target id, newest first. */
export function noteLinkIndex(index: AnnotationIndex, library: Library): Map<string, string[]> {
  return linkData(index, library).byTarget;
}

/** Everything some note links to, by target id. */
export function linkedTargets(index: AnnotationIndex, library: Library): Map<string, LinkTarget> {
  return linkData(index, library).targets;
}

/**
 * Every note about a subject ("character:hazel"): the ones naming it under
 * "About", the ones written on it, and the ones linking to it, newest first.
 */
export function notesAbout(index: AnnotationIndex, library: Library, id: string): string[] {
  const named = index.bySubject.get(id) ?? [];
  const linked = noteLinkIndex(index, library).get(id) ?? [];
  if (!linked.length) return named;
  const want = new Set([...named, ...linked]);
  return index.all.filter((e) => want.has(e.id)).map((e) => e.id);
}
