/**
 * What a note is about: characters, creators, storylines and series from
 * the library, found by name as you type, and the ones an issue already
 * names offered first. A subject keeps the name it was picked under, so it
 * still reads well if it leaves the library.
 */
import { subjectId } from './annotations';
import { creatorKey } from './library/shared';
import type { Comic, Library } from './library';
import type { NoteSubject, NoteSubjectKind } from './types';
import type { Route } from '../router';

export const SUBJECT_KIND_NAMES: Record<NoteSubjectKind, string> = {
  character: 'Character',
  creator: 'Creator',
  storyline: 'Storyline',
  series: 'Series',
  other: 'Subject',
};

/** Where a subject's page is, when it has one. */
export function subjectRoute(s: NoteSubject): Route | null {
  if (!s.key) return null;
  switch (s.kind) {
    case 'character':
      return { name: 'characterDetail', key: s.key };
    case 'creator':
      return { name: 'creatorDetail', key: s.key };
    case 'storyline':
      return { name: 'storylineDetail', key: s.key };
    case 'series':
      return { name: 'seriesDetail', key: s.key };
    default:
      return null;
  }
}

/** The characters, writers and artists, storylines and series an issue names, to offer first when writing a note on it. */
export function issueSubjects(library: Library, comic: Comic): NoteSubject[] {
  const out: NoteSubject[] = [];
  for (const name of [...comic.characters, ...comic.teams]) {
    const c = library.charactersByKey.get(creatorKey(name));
    if (c) out.push({ kind: 'character', key: c.key, name: c.name });
  }
  for (const role of ['writer', 'penciller', 'inker', 'colorist', 'letterer'] as const) {
    for (const name of comic.creators[role] ?? []) {
      const c = library.creatorsByKey.get(creatorKey(name));
      if (c) out.push({ kind: 'creator', key: c.key, name: c.name });
    }
  }
  for (const st of comic.storylines) out.push({ kind: 'storyline', key: st.key, name: st.name });
  const seen = new Set<string>();
  return out.filter((s) => {
    const id = subjectId(s);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** How well a name matches what's typed: 0 starts with it, 1 a word starts with it, 2 holds it, -1 not at all. */
function rank(name: string, q: string): number {
  const n = fold(name);
  if (n.startsWith(q)) return 0;
  if (n.split(/[^a-z0-9]+/).some((w) => w.startsWith(q))) return 1;
  return n.includes(q) ? 2 : -1;
}

const KIND_ORDER: NoteSubjectKind[] = ['character', 'creator', 'storyline', 'series'];

/** Characters, creators, storylines and series whose names match what's typed, best first. */
export function searchSubjects(library: Library, typed: string, limit = 8): NoteSubject[] {
  const q = fold(typed.trim());
  if (q.length < 2) return [];
  const found: Array<{ s: NoteSubject; r: number }> = [];
  const add = (kind: NoteSubjectKind, key: string, name: string) => {
    const r = rank(name, q);
    if (r >= 0) found.push({ s: { kind, key, name }, r });
  };
  for (const c of library.characters) add('character', c.key, c.name);
  for (const c of library.creators) add('creator', c.key, c.name);
  for (const st of library.storylines) add('storyline', st.key, st.name);
  for (const se of library.series) add('series', se.key, se.volumeLabel ? `${se.name} (${se.volumeLabel})` : se.name);
  found.sort((a, b) => a.r - b.r || KIND_ORDER.indexOf(a.s.kind) - KIND_ORDER.indexOf(b.s.kind) || a.s.name.length - b.s.name.length || a.s.name.localeCompare(b.s.name));
  return found.slice(0, limit).map((f) => f.s);
}
