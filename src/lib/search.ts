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

let cached: { library: Library; index: MiniSearch<Doc> } | null = null;

function build(library: Library): MiniSearch<Doc> {
  const index = new MiniSearch<Doc>({
    fields: ['name', 'extra', 'people'],
    storeFields: ['kind'],
    searchOptions: { boost: { name: 3, people: 2 }, prefix: true, fuzzy: 0.15, combineWith: 'AND' },
    processTerm: (t) => t.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase(),
  });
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
  index.addAll(docs.filter((d) => (seen.has(d.id) ? false : (seen.add(d.id), true))));
  return index;
}

export interface SearchHits {
  series: string[];
  comics: string[];
  creators: string[];
  characters: string[];
  storylines: string[];
}

export function searchLibrary(library: Library, query: string): SearchHits {
  if (!cached || cached.library !== library) cached = { library, index: build(library) };
  const q = query.trim();
  const hits: SearchHits = { series: [], comics: [], creators: [], characters: [], storylines: [] };
  if (!q) return hits;
  for (const r of cached.index.search(q)) {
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
