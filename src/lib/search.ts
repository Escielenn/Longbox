import MiniSearch from 'minisearch';
import { CREATOR_ROLES } from './comicInfo';
import type { Library } from './library';

interface Doc {
  id: string;
  kind: 'series' | 'comic' | 'creator';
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
    const extra = [c.number ? `#${c.number} ${c.number}` : '', c.title, c.year, c.info?.storyArc?.join(' '), c.info?.characters?.join(' '), c.file.name]
      .filter(Boolean)
      .join(' ');
    docs.push({ id: `c:${c.id}`, kind: 'comic', name: c.seriesName, extra, people: people.join(' ') });
  }
  for (const p of library.creators) docs.push({ id: `p:${p.key}`, kind: 'creator', name: p.name, extra: '', people: '' });
  index.addAll(docs);
  return index;
}

export interface SearchHits {
  series: string[];
  comics: string[];
  creators: string[];
}

export function searchLibrary(library: Library, query: string): SearchHits {
  if (!cached || cached.library !== library) cached = { library, index: build(library) };
  const q = query.trim();
  const hits: SearchHits = { series: [], comics: [], creators: [] };
  if (!q) return hits;
  for (const r of cached.index.search(q)) {
    const id = String(r.id);
    if (id.startsWith('s:')) hits.series.push(id.slice(2));
    else if (id.startsWith('c:')) hits.comics.push(id.slice(2));
    else hits.creators.push(id.slice(2));
  }
  return hits;
}
