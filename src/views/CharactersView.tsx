import { useMemo } from 'react';
import { LetterRail } from '../components/LetterRail';
import { EmptyState, PageHeader } from '../components/Shell';
import { plural } from '../lib/format';
import { initialLetter } from '../lib/letters';
import { sortableName, type CharacterEntry } from '../lib/library';
import { routeHref } from '../router';
import { useStore } from '../store/store';
import { PeopleTabs, RAIL_FROM } from './CreatorsView';
import { useRemembered } from '../hooks/useRemembered';

type Kind = 'all' | 'characters' | 'teams';

const initialOf = (c: CharacterEntry) => initialLetter(sortableName(c.name));
const characterLetter = (letter: string) => document.getElementById(`char-${letter}`);

export function characterCount(c: CharacterEntry): string {
  if (c.comicIds.length) return plural(c.comicIds.length, 'issue');
  return `in ${plural(c.series.length, 'series', 'series')}`;
}

export function CharactersView() {
  const characters = useStore((s) => s.library.characters);
  const [q, setQ] = useRemembered('characters.q', '');
  const [kind, setKind] = useRemembered<Kind>('characters.kind', 'all');

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = characters.filter((c) => (!needle || c.name.toLowerCase().includes(needle)) && (kind === 'all' || (kind === 'teams') === c.team));
    const map = new Map<string, CharacterEntry[]>();
    for (const c of list) {
      const k = initialOf(c);
      map.set(k, [...(map.get(k) ?? []), c]);
    }
    return [...map.entries()];
  }, [characters, q, kind]);
  const letters = useMemo(() => new Set(groups.map(([l]) => l)), [groups]);
  const total = groups.reduce((n, [, l]) => n + l.length, 0);

  if (!characters.length) {
    return (
      <div className="page">
        <PageHeader title="Characters" />
        <PeopleTabs current="characters" />
        <EmptyState title="No characters yet">
          <p>
            Characters come from the Characters and Teams tags in your files’ ComicInfo.xml, and from ComicVine: a matched series brings its cast, and
            looking up a series’ issues on ComicVine (from its menu) adds who’s in each one.
          </p>
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        title={
          <>
            Characters <span className="count-pill">{total.toLocaleString()}</span>
          </>
        }
      />
      <PeopleTabs current="characters" />
      <div className="toolbar">
        <div className="segmented" role="radiogroup" aria-label="Show">
          {(
            [
              ['all', 'Everyone'],
              ['characters', 'Characters'],
              ['teams', 'Teams'],
            ] as Array<[Kind, string]>
          ).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'is-on' : ''} onClick={() => setKind(k)}>
              {label}
            </button>
          ))}
        </div>
        <input className="input input-filter" type="search" placeholder="Find a character" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a character" />
      </div>
      {total >= RAIL_FROM ? <LetterRail present={letters} target={characterLetter} label="Jump to characters by letter" /> : null}
      <div className="creator-index">
        {groups.map(([letter, list]) => (
          <section key={letter} className="creator-group" aria-labelledby={`char-${letter}`}>
            <h2 id={`char-${letter}`} className="letter">
              {letter}
            </h2>
            <ul>
              {list.map((c) => (
                <li key={c.key}>
                  <a className="creator-row" href={routeHref({ name: 'characterDetail', key: c.key })}>
                    <span className="creator-name">{c.name}</span>
                    <span className="creator-roles">{c.team ? 'Team' : ''}</span>
                    <span className="creator-count">{characterCount(c)}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
