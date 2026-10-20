/** Characters and teams across your comics and the casts ComicVine lists. */
import type { CharacterEntry, Comic, Series } from '../library';
import { naturalCompare } from '../naturalSort';
import { creatorKey, sortableName } from './shared';

/** Characters and teams: who's in the issues you have, and the casts ComicVine lists for matched series. */
export function buildCharacters(comics: Comic[], series: Series[]): CharacterEntry[] {
  const map = new Map<string, { names: Map<string, number>; teamVotes: number; charVotes: number; comics: Set<string>; series: Map<string, number> }>();
  const touch = (name: string, team: boolean) => {
    const k = creatorKey(name);
    if (!k) return null;
    let e = map.get(k);
    if (!e) map.set(k, (e = { names: new Map(), teamVotes: 0, charVotes: 0, comics: new Set(), series: new Map() }));
    e.names.set(name, (e.names.get(name) ?? 0) + 1);
    if (team) e.teamVotes++;
    else e.charVotes++;
    return e;
  };
  for (const c of comics) {
    for (const n of c.characters) touch(n, false)?.comics.add(c.id);
    for (const n of c.teams) touch(n, true)?.comics.add(c.id);
  }
  for (const s of series) {
    for (const ch of s.cv?.characters ?? []) {
      const e = touch(ch.name, false);
      if (e) e.series.set(s.key, Math.max(e.series.get(s.key) ?? 0, ch.count));
    }
  }
  return [...map.entries()]
    .map(([key, e]) => ({
      key,
      name: [...e.names.entries()].sort((a, b) => b[1] - a[1])[0][0],
      team: e.teamVotes > e.charVotes,
      comicIds: [...e.comics],
      series: [...e.series.entries()].map(([k, count]) => ({ key: k, count })).sort((a, b) => b.count - a.count),
    }))
    .sort((a, b) => naturalCompare(sortableName(a.name), sortableName(b.name)));
}
