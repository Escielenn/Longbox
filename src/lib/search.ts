import MiniSearch from 'minisearch';
import { CREATOR_ROLES } from './comicInfo';
import type { Library } from './library';

interface Doc {
  id: string;
  kind: 'series' | 'comic' | 'creator' | 'character' | 'storyline';
  name: string;
  extra: string;
  people: string;
}

function newIndex(): MiniSearch<Doc> {
  return new MiniSearch<Doc>({
    fields: ['name', 'extra', 'people'],
    storeFields: ['kind'],
    searchOptions: { boost: { name: 3, people: 2 }, prefix: true, fuzzy: 0.15, combineWith: 'AND' },
    processTerm: (t) => t.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase(),
  });
}

/** What gets searched, one document per series, issue, creator, character and storyline. */
function documents(library: Library): Doc[] {
  const docs: Doc[] = [];
  for (const s of library.series) {
    const people = new Set<string>();
    for (const r of CREATOR_ROLES) for (const n of s.creators[r] ?? []) people.add(n);
    for (const p of s.cv?.people ?? []) people.add(p.name);
    docs.push({ id: `s:${s.key}`, kind: 'series', name: s.name, extra: [s.publisher, s.volumeLabel].filter(Boolean).join(' '), people: [...people].join(' ') });
  }
  for (const c of library.comics) {
    const people = CREATOR_ROLES.flatMap((r) => c.creators[r] ?? []);
    const extra = [
      c.number ? `#${c.number} ${c.number}` : '',
      c.title,
      c.year,
      c.storylines.map((x) => x.name).join(' '),
      c.info?.storyArc?.join(' '),
      c.characters.join(' '),
      c.teams.join(' '),
      c.file.name,
    ]
      .filter(Boolean)
      .join(' ');
    docs.push({ id: `c:${c.id}`, kind: 'comic', name: c.seriesName, extra, people: people.join(' ') });
  }
  for (const p of library.creators) docs.push({ id: `p:${p.key}`, kind: 'creator', name: p.name, extra: '', people: '' });
  for (const ch of library.characters) docs.push({ id: `h:${ch.key}`, kind: 'character', name: ch.name, extra: ch.team ? 'team' : '', people: '' });
  for (const st of library.storylines) docs.push({ id: `a:${st.key}`, kind: 'storyline', name: st.name, extra: [st.publisher, st.years?.[0]].filter(Boolean).join(' '), people: '' });
  // The index refuses a repeated id (and would take the whole app down with it), so each goes in once.
  const seen = new Set<string>();
  return docs.filter((d) => (seen.has(d.id) ? false : (seen.add(d.id), true)));
}

const signature = (d: Doc) => `${d.kind}\u0001${d.name}\u0001${d.extra}\u0001${d.people}`;

/**
 * The index is kept between library changes and brought up to date one
 * document at a time: a rating, a page read or a cover found changes nothing
 * searched, so it costs no indexing at all; a new comic or tag costs one entry.
 */
let index: MiniSearch<Doc> | null = null;
let indexedFor: Library | null = null;
let indexed = new Map<string, string>();

function indexFor(library: Library): MiniSearch<Doc> {
  if (index && indexedFor === library) return index;
  const docs = documents(library);
  const next = new Map<string, string>();
  if (!index) {
    index = newIndex();
    index.addAll(docs);
    for (const d of docs) next.set(d.id, signature(d));
  } else {
    for (const d of docs) {
      const sig = signature(d);
      next.set(d.id, sig);
      const before = indexed.get(d.id);
      if (before === undefined) index.add(d);
      else if (before !== sig) index.replace(d);
    }
    for (const id of indexed.keys()) if (!next.has(id)) index.discard(id);
  }
  indexed = next;
  indexedFor = library;
  return index;
}

/** Build or update the index ahead of a search (when the search box gets focus). */
export function warmSearch(library: Library): void {
  indexFor(library);
}

export interface SearchHits {
  series: string[];
  comics: string[];
  creators: string[];
  characters: string[];
  storylines: string[];
}

export function searchLibrary(library: Library, query: string): SearchHits {
  const q = query.trim();
  const hits: SearchHits = { series: [], comics: [], creators: [], characters: [], storylines: [] };
  if (!q) return hits;
  for (const r of indexFor(library).search(q)) {
    const id = String(r.id);
    const rest = id.slice(2);
    if (id.startsWith('s:')) hits.series.push(rest);
    else if (id.startsWith('c:')) hits.comics.push(rest);
    else if (id.startsWith('h:')) hits.characters.push(rest);
    else if (id.startsWith('a:')) hits.storylines.push(rest);
    else hits.creators.push(rest);
  }
  return hits;
}
